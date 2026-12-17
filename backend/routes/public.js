const express = require('express');
const { Organization, Event, Day, Sport, Team } = require('../models');
const { E, fromMongoose } = require('../lib/errors');
const { Check, isId } = require('../lib/validate');
const { limitByIp } = require('../lib/rateLimit');
const publicCache = require('../lib/publicCache');
const { ownTeam, eventTheme, iso } = require('../lib/serialize');
const slots = require('../services/slots');

const router = express.Router();

const isToken = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{8,100}$/.test(value);

/** Polja tima iz tijela zahtjeva (docs/API.md, 3.4). Kod izmjene (`partial`) provjeravaju se samo poslana polja. */
function readTeamFields(check, { sport, emailRequired, partial = false }) {
  const out = {};
  const nazivTima = check.text('nazivTima', { required: !partial, min: 1, max: 80 });
  const odgovornaOsoba = check.text('odgovornaOsoba', { required: !partial, min: 1, max: 120 });
  if (nazivTima !== undefined) out.nazivTima = nazivTima;
  if (odgovornaOsoba !== undefined) out.odgovornaOsoba = odgovornaOsoba;

  if (!partial || check.has('email')) {
    const email = check.email('email', { required: emailRequired });
    if (email !== undefined) out.email = email;
  }

  if (!partial || check.has('clanovi')) {
    const raw = check.body.clanovi;
    const min = sport.minClanovi ?? 1;
    const max = sport.maxClanovi;
    if (!Array.isArray(raw)) check.fail('clanovi', 'Obavezno polje');
    else if (raw.length < min || raw.length > max) {
      check.fail('clanovi', min === max ? `Tim mora imati točno ${min} članova` : `Broj članova mora biti između ${min} i ${max}`);
    } else if (!raw.every((c) => typeof c === 'string' && c.trim().length >= 1 && c.trim().length <= 80)) {
      check.fail('clanovi', 'Ime svakog člana mora imati 1 do 80 znakova');
    } else out.clanovi = raw.map((c) => c.trim());
  }
  return out;
}

router.get('/teams/:qrToken', async (req, res) => {
  if (!isToken(req.params.qrToken)) throw E.notFound();
  const team = await Team.findOne({ qrToken: req.params.qrToken, event: { $ne: null } }).lean();
  if (!team) throw E.notFound();
  const ctx = await teamContext(team);
  res.json({
    team: {
      nazivTima: team.nazivTima,
      clanovi: team.clanovi,
      status: team.status,
      waitlistPosition: await slots.waitlistPosition(team),
      checkedInAt: iso(team.checkedInAt),
      sport: { naziv: ctx.sport.naziv, vrijeme: ctx.sport.vrijeme || '', lokacija: ctx.sport.lokacija || '' },
      day: { naziv: ctx.day.naziv, datum: iso(ctx.day.datum) },
      event: { naziv: ctx.event.naziv, theme: eventTheme(ctx.event) },
      organization: { naziv: ctx.org.naziv, slug: ctx.org.slug },
    },
  });
});

async function teamContext(team) {
  const [sport, day, event] = await Promise.all([
    Sport.findById(team.sport).lean(),
    Day.findById(team.day).lean(),
    Event.findById(team.event).lean(),
  ]);
  const org = event ? await Organization.findById(event.organization).lean() : null;
  if (!sport || !day || !event || !org) throw E.notFound();
  return { sport, day, event, org };
}

async function manageResponse(team) {
  const ctx = await teamContext(team);
  return {
    team: ownTeam(team, ctx.sport, ctx.day, await slots.waitlistPosition(team)),
    event: { naziv: ctx.event.naziv, theme: eventTheme(ctx.event), closesAt: iso(ctx.event.closesAt) },
    organization: { naziv: ctx.org.naziv, slug: ctx.org.slug },
    canCancel: team.status !== 'cancelled' && !team.checkedInAt,
  };
}

const findByManageToken = (token) => (isToken(token) ? Team.findOne({ manageToken: token, event: { $ne: null } }).lean() : null);

router.get('/manage/:manageToken', async (req, res) => {
  const team = await findByManageToken(req.params.manageToken);
  if (!team) throw E.notFound();
  res.json(await manageResponse(team));
});

router.post('/manage/:manageToken/cancel', limitByIp('cancel'), async (req, res) => {
  const checkedIn = () => E.conflict('Tim je već označen kao pristigao i ne može odustati');
  let team = await findByManageToken(req.params.manageToken);
  if (!team) throw E.notFound();
  if (team.status !== 'cancelled') {
    if (team.checkedInAt) throw checkedIn();
    const before = await slots.cancelTeam(team._id, { checkedInAt: null });
    team = await Team.findById(team._id).lean();
    if (!team) throw E.notFound();
    // Nije stornirano jer je tim u međuvremenu označen kao pristigao.
    if (!before && team.status !== 'cancelled') throw checkedIn();
  }
  res.json(await manageResponse(team));
});

router.get('/:orgSlug', async (req, res) => {
  const cfg = await publicCache.get(req.params.orgSlug);
  if (!cfg) throw E.notFound('Organizacija ne postoji');
  const now = Date.now();
  res.json({
    serverTime: new Date(now).toISOString(),
    organization: cfg.organization,
    event: cfg.event ? { ...cfg.eventPublic, registration: publicCache.registrationState(cfg.event, now) } : null,
    days: cfg.days,
  });
});

router.post('/:orgSlug/teams', limitByIp('signup'), async (req, res) => {
  // 1. Konfiguracija iz keša, prozor prijava i validacija tijela.
  const cfg = await publicCache.get(req.params.orgSlug);
  if (!cfg) throw E.notFound('Organizacija ne postoji');
  const { event } = cfg;
  if (!event) throw E.closed('Prijave trenutno nisu u tijeku');
  const state = publicCache.registrationState(event);
  if (state === 'upcoming') throw E.notOpen(iso(event.opensAt));
  if (state === 'closed') throw E.closed();

  const check = new Check(req.body);
  const sportId = check.id('sportId', { required: true });
  check.done();
  const entry = cfg.sports.get(sportId.toLowerCase());
  if (!entry || entry.sport.aktivan === false) throw E.notFound('Sport ne postoji ili nije dostupan za prijavu');
  const { sport, day } = entry;
  const features = event.features || {};
  const fields = readTeamFields(check, { sport, emailRequired: features.email === true });
  check.done();

  // 2. i 3. Atomsko zauzimanje mjesta ili lista čekanja.
  let status = 'confirmed';
  let waitlistSeq = null;
  const claimed = Boolean(await Sport.claimSlot(sport._id));
  if (!claimed) {
    if (features.waitlist === false) throw E.sportFull();
    waitlistSeq = await Sport.nextWaitlistSeq(sport._id);
    if (waitlistSeq == null) throw E.notFound('Sport ne postoji ili nije dostupan za prijavu');
    status = 'waitlist';
  }

  // 4. Upis tima; ako padne, zauzeto mjesto se vraća.
  let team;
  try {
    team = await Team.create({
      event: event._id,
      day: day._id,
      sport: sport._id,
      nazivTima: fields.nazivTima,
      odgovornaOsoba: fields.odgovornaOsoba,
      email: fields.email || undefined,
      clanovi: fields.clanovi,
      status,
      waitlistSeq,
    });
  } catch (err) {
    if (claimed) await slots.releaseAndSettle(sport._id);
    const field = Team.duplicateField(err);
    if (field === 'nazivTima') throw E.duplicateTeam();
    if (field === 'odgovornaOsoba') throw E.duplicateContact();
    throw fromMongoose(err) || err;
  }

  // 5. Email se samo stavlja u red (enqueueEmail ne baca grešku); upis ide usporedno s čitanjima ispod.
  const emailJob = slots.enqueueEmail(team, status, features);

  let position = null;
  if (status === 'waitlist') {
    // Mjesto se moglo osloboditi između neuspjelog claimSlot i upisa tima (npr. nečije odustajanje
    // nije vidjelo ovu prijavu na listi). Jedno čitanje to otkriva i tada se lista čekanja poravna.
    const [count, free] = await Promise.all([
      slots.waitlistPosition(team),
      Sport.exists({ _id: sport._id, aktivan: true, $expr: { $lt: ['$confirmedCount', '$maxTimovi'] } }),
    ]);
    position = count;
    // count === 0: tim je u međuvremenu već promoviran s liste.
    if (count === 0 || (free && (await slots.fillFromWaitlist(sport._id)) > 0)) {
      team = (await Team.findById(team._id)) || team;
      position = await slots.waitlistPosition(team);
    }
  }

  await emailJob;

  // 6.
  res.status(201).json({ team: ownTeam(team, sport, day, position) });
});

module.exports = router;
module.exports.readTeamFields = readTeamFields;
