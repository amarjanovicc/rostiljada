const express = require('express');
const { Day, Sport, Team } = require('../../models');
const { E, fromMongoose } = require('../../lib/errors');
const { Check, isId, toId, escapeRegex, queryString } = require('../../lib/validate');
const { teamResource, iso } = require('../../lib/serialize');
const { isVoditelj, hasSport, getEvent, getTeam, scopeTeam } = require('../../lib/scope');
const { nameKey } = require('../../utils/normalize');
const slots = require('../../services/slots');
const { readTeamFields } = require('../public');
const { allow } = require('../../middleware/authenticate');

const router = express.Router();

/** Filter za listu i export. Voditelj uvijek ostaje unutar `user.sports`. */
function teamFilter(user, event, query) {
  const filter = { event: event._id };
  const sportId = queryString(query, 'sportId');
  const dayId = queryString(query, 'dayId');
  const status = queryString(query, 'status');
  const checkedIn = queryString(query, 'checkedIn');
  const q = queryString(query, 'q');

  if (sportId !== undefined) {
    if (!isId(sportId)) throw E.validation({ sportId: 'Neispravan ID' });
    if (!hasSport(user, sportId)) throw E.notFound();
    filter.sport = toId(sportId);
  } else if (isVoditelj(user)) {
    filter.sport = { $in: user.sports || [] };
  }
  if (dayId !== undefined) {
    if (!isId(dayId)) throw E.validation({ dayId: 'Neispravan ID' });
    filter.day = toId(dayId);
  }
  if (status === undefined) filter.status = { $ne: 'cancelled' };
  else if (status !== 'all') {
    const list = status.split(',').map((s) => s.trim()).filter(Boolean);
    if (!list.length || !list.every((s) => Team.STATUSES.includes(s))) throw E.validation({ status: 'Neispravna vrijednost' });
    filter.status = { $in: list };
  }
  if (checkedIn !== undefined) {
    if (checkedIn !== 'true' && checkedIn !== 'false') throw E.validation({ checkedIn: 'Neispravna vrijednost' });
    filter.checkedInAt = checkedIn === 'true' ? { $ne: null } : null;
  }
  if (q !== undefined && q.trim()) {
    const term = q.trim();
    if (term.length > 100) throw E.validation({ q: 'Najviše 100 znakova' });
    // Korisnički unos se escapira prije nego što postane regularni izraz.
    const rx = new RegExp(escapeRegex(term), 'i');
    const or = [{ nazivTima: rx }, { odgovornaOsoba: rx }, { clanovi: rx }];
    const key = nameKey(term);
    if (key) or.push({ nazivKey: new RegExp(escapeRegex(key)) });
    filter.$or = or;
  }
  return filter;
}

/** Sportovi i dani eventa, poredani kao na javnoj stranici. */
async function eventLayout(event) {
  const [days, sports] = await Promise.all([
    Day.find({ event: event._id }).sort({ redoslijed: 1, _id: 1 }).lean(),
    Sport.find({ event: event._id }).sort({ redoslijed: 1, _id: 1 }).lean(),
  ]);
  const dayById = new Map(days.map((d) => [String(d._id), d]));
  const dayIndex = new Map(days.map((d, i) => [String(d._id), i]));
  const ordered = [...sports].sort((a, b) => (dayIndex.get(String(a.day)) ?? 1e9) - (dayIndex.get(String(b.day)) ?? 1e9));
  return { dayById, sportById: new Map(sports.map((s) => [String(s._id), s])), sportOrder: ordered.map((s) => s._id) };
}

/** Redoslijed: sport, pa potvrđeni prije liste čekanja (stornirani zadnji), pa vrijeme prijave. */
function sortedPipeline(filter, sportOrder) {
  return [
    { $match: filter },
    {
      $addFields: {
        _sportOrder: { $indexOfArray: [sportOrder, '$sport'] },
        _statusOrder: {
          $switch: {
            branches: [
              { case: { $eq: ['$status', 'confirmed'] }, then: 0 },
              { case: { $eq: ['$status', 'waitlist'] }, then: 1 },
            ],
            default: 2,
          },
        },
      },
    },
    { $sort: { _sportOrder: 1, _statusOrder: 1, waitlistSeq: 1, createdAt: 1, _id: 1 } },
    { $project: { _sportOrder: 0, _statusOrder: 0, manageToken: 0, nazivKey: 0, kontaktKey: 0 } },
  ];
}

function pageParam(query, key, fallback, max) {
  const raw = queryString(query, key);
  if (raw === undefined) return fallback;
  if (!/^\d{1,6}$/.test(raw) || Number(raw) < 1) throw E.validation({ [key]: 'Neispravna vrijednost' });
  return Math.min(Number(raw), max);
}

async function oneTeam(team) {
  const [sport, day, position] = await Promise.all([
    Sport.findById(team.sport).select('naziv').lean(),
    Day.findById(team.day).select('naziv').lean(),
    slots.waitlistPosition(team),
  ]);
  return teamResource(team, sport, day, position);
}

// ---------- Lista i export ----------

router.get('/events/:eventId/teams', async (req, res) => {
  const event = await getEvent(req.user, req.params.eventId);
  const filter = teamFilter(req.user, event, req.query);
  const page = pageParam(req.query, 'page', 1, 100000);
  const limit = pageParam(req.query, 'limit', 100, 500);
  const layout = await eventLayout(event);
  const [teams, total] = await Promise.all([
    Team.aggregate([...sortedPipeline(filter, layout.sportOrder), { $skip: (page - 1) * limit }, { $limit: limit }]).allowDiskUse(true),
    Team.countDocuments(filter),
  ]);
  const positions = await slots.waitlistPositions(teams);
  res.json({
    items: teams.map((t) =>
      teamResource(t, layout.sportById.get(String(t.sport)), layout.dayById.get(String(t.day)), positions.get(String(t._id)) ?? null)
    ),
    total,
    page,
    limit,
  });
});

const STATUS_LABELS = { confirmed: 'Potvrđen', waitlist: 'Lista čekanja', cancelled: 'Storniran' };

/** Ćelija CSV-a: zaštita od formula (=, +, -, @) i navodnici gdje trebaju. */
function csvCell(value) {
  let text = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const csvRow = (cells) => `${cells.map(csvCell).join(';')}\r\n`;

router.get('/events/:eventId/teams/export', async (req, res) => {
  const event = await getEvent(req.user, req.params.eventId);
  const filter = teamFilter(req.user, event, req.query);
  const layout = await eventLayout(event);
  const cursor = Team.aggregate(sortedPipeline(filter, layout.sportOrder)).allowDiskUse(true).cursor();

  res.status(200);
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="prijave-${event.slug}.csv"`);
  res.write('\uFEFF');
  res.write(csvRow(['Dan', 'Sport', 'Status', 'Naziv tima', 'Kontakt', 'Email', 'Članovi', 'Prijavljen', 'Pristigao']));
  try {
    for await (const team of cursor) {
      const sport = layout.sportById.get(String(team.sport));
      const day = layout.dayById.get(String(team.day));
      const row = csvRow([
        day ? day.naziv : '',
        sport ? sport.naziv : '',
        STATUS_LABELS[team.status] || team.status,
        team.nazivTima,
        team.odgovornaOsoba,
        team.email || '',
        (team.clanovi || []).join(', '),
        iso(team.createdAt) || '',
        iso(team.checkedInAt) || '',
      ]);
      if (!res.write(row)) await new Promise((resolve) => res.once('drain', resolve));
    }
    res.end();
  } catch (err) {
    // Zaglavlja su već poslana; prekid veze je jedini način da klijent ne dobije "uspješan" krnji CSV.
    console.error(err);
    res.destroy(err);
  }
});

// ---------- Jedan tim ----------

router.get('/teams/:id', async (req, res) => {
  const { team } = await getTeam(req.user, req.params.id);
  res.json(await oneTeam(team));
});

router.patch('/teams/:id', async (req, res) => {
  const { team, event } = await getTeam(req.user, req.params.id);
  const sport = await Sport.findById(team.sport).lean();
  if (!sport) throw E.notFound();
  const check = new Check(req.body);
  const emailRequired = Boolean(event.features && event.features.email);
  const fields = readTeamFields(check, { sport, emailRequired, partial: true });
  check.done();

  if (fields.nazivTima !== undefined) team.nazivTima = fields.nazivTima;
  if (fields.odgovornaOsoba !== undefined) team.odgovornaOsoba = fields.odgovornaOsoba;
  if (fields.email !== undefined) team.email = fields.email === null ? undefined : fields.email;
  if (fields.clanovi !== undefined) team.clanovi = fields.clanovi;
  try {
    // save() pokreće hook koji osvježava nazivKey i kontaktKey.
    await team.save();
  } catch (err) {
    const field = Team.duplicateField(err);
    if (field === 'nazivTima') throw E.duplicateTeam();
    if (field === 'odgovornaOsoba') throw E.duplicateContact();
    throw fromMongoose(err) || err;
  }
  // Ako je tim storniran dok se spremao, ključevi ne smiju ostati (blokirali bi ponovnu prijavu).
  await Team.updateOne({ _id: team._id, status: 'cancelled' }, { $unset: Team.CANCEL_UNSET });
  res.json(await oneTeam(await Team.findById(team._id).lean()));
});

router.post('/teams/:id/cancel', async (req, res) => {
  const { team } = await getTeam(req.user, req.params.id);
  await slots.cancelTeam(team._id);
  const fresh = await Team.findById(team._id).lean();
  if (!fresh) throw E.notFound();
  res.json(await oneTeam(fresh));
});

router.delete('/teams/:id', allow('superadmin', 'orgadmin'), async (req, res) => {
  const { team } = await getTeam(req.user, req.params.id);
  await slots.deleteTeam(team._id);
  res.status(204).end();
});

// ---------- Check-in ----------

async function checkIn(res, team, event) {
  if (!event.features || event.features.checkIn !== true) throw E.featureDisabled('Check-in nije uključen za ovaj event');
  const notConfirmed = (status) =>
    status === 'waitlist'
      ? E.conflict('Tim je na listi čekanja i ne može se označiti kao pristigao', { reason: 'waitlist' })
      : E.conflict('Prijava tima je stornirana', { reason: 'cancelled' });
  if (team.status !== 'confirmed') throw notConfirmed(team.status);

  const updated = await Team.findOneAndUpdate(
    { _id: team._id, status: 'confirmed', checkedInAt: null },
    { $set: { checkedInAt: new Date() } },
    { new: true }
  ).lean();
  let current = updated;
  if (!updated) {
    current = await Team.findById(team._id).lean();
    if (!current) throw E.notFound();
    if (current.status !== 'confirmed') throw notConfirmed(current.status);
  }
  res.json({ team: await oneTeam(current), alreadyCheckedIn: !updated });
}

router.post('/check-in', async (req, res) => {
  const qrToken = req.body && req.body.qrToken;
  if (typeof qrToken !== 'string' || !qrToken.trim()) throw E.validation({ qrToken: 'Obavezno polje' });
  const token = qrToken.trim();
  const found = token.length <= 100 ? await Team.findOne({ qrToken: token, event: { $ne: null } }) : null;
  const { team, event } = await scopeTeam(req.user, found);
  await checkIn(res, team, event);
});

router.post('/teams/:id/check-in', async (req, res) => {
  const { team, event } = await getTeam(req.user, req.params.id);
  await checkIn(res, team, event);
});

router.delete('/teams/:id/check-in', async (req, res) => {
  const { team, event } = await getTeam(req.user, req.params.id);
  if (!event.features || event.features.checkIn !== true) throw E.featureDisabled('Check-in nije uključen za ovaj event');
  const updated = await Team.findOneAndUpdate({ _id: team._id }, { $set: { checkedInAt: null } }, { new: true }).lean();
  if (!updated) throw E.notFound();
  res.json({ team: await oneTeam(updated), alreadyCheckedIn: false });
});

module.exports = router;
