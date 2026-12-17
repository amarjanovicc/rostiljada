const express = require('express');
const { Organization, Event, Day, Sport, Team, User } = require('../../models');
const { STATUSES } = require('../../models/Event');
const { DEFAULT_THEME } = require('../../models/theme');
const { E, fromMongoose, isDuplicateKey } = require('../../lib/errors');
const { Check, isId, isObject, queryString } = require('../../lib/validate');
const { eventResource, dayResource, sportResource, EMPTY_STATS } = require('../../lib/serialize');
const { isSuper, isVoditelj, getEvent, getDay, getSport } = require('../../lib/scope');
const publicCache = require('../../lib/publicCache');
const slots = require('../../services/slots');
const { allow } = require('../../middleware/authenticate');

const router = express.Router();
const admins = allow('superadmin', 'orgadmin');

/** Sprema dokument; dupli ključ -> 409 conflict, greška validacije -> 400. Uvijek poništava javni keš. */
async function save(doc, conflictMessage) {
  try {
    await doc.save();
  } catch (err) {
    if (isDuplicateKey(err)) throw E.conflict(conflictMessage);
    throw fromMongoose(err) || err;
  } finally {
    publicCache.invalidate();
  }
  return doc;
}

/** Statistika prijava po eventu. Voditelj vidi samo brojke svojih sportova. */
async function statsFor(user, eventIds) {
  const match = { event: { $in: eventIds } };
  if (isVoditelj(user)) match.sport = { $in: user.sports || [] };
  const rows = await Team.aggregate([
    { $match: match },
    {
      $group: {
        _id: { event: '$event', status: '$status' },
        n: { $sum: 1 },
        checkedIn: { $sum: { $cond: [{ $ne: [{ $ifNull: ['$checkedInAt', null] }, null] }, 1, 0] } },
      },
    },
  ]);
  const stats = new Map();
  for (const row of rows) {
    const key = String(row._id.event);
    const s = stats.get(key) || { ...EMPTY_STATS };
    if (row._id.status in s) s[row._id.status] = row.n;
    if (row._id.status === 'confirmed') s.checkedIn = row.checkedIn;
    stats.set(key, s);
  }
  return stats;
}

async function waitlistCounts(filter) {
  const rows = await Team.aggregate([{ $match: { ...filter, status: 'waitlist' } }, { $group: { _id: '$sport', n: { $sum: 1 } } }]);
  return new Map(rows.map((r) => [String(r._id), r.n]));
}

async function oneEvent(user, event) {
  const [org, stats] = await Promise.all([Organization.findById(event.organization).lean(), statsFor(user, [event._id])]);
  return eventResource(event, org, stats.get(String(event._id)));
}

async function oneSport(sport) {
  const counts = await waitlistCounts({ sport: sport._id });
  return sportResource(sport, counts.get(String(sport._id)) || 0);
}

/** Čita polja eventa iz tijela i postavlja ih na dokument. */
function applyEventFields(check, event, { create }) {
  const naziv = check.text('naziv', { required: create, min: 1, max: 160 });
  const slug = check.slug('slug', { required: create });
  const opensAt = check.date('opensAt');
  const closesAt = check.date('closesAt');
  const logoUrl = check.url('logoUrl');
  const contactEmail = check.email('contactEmail');
  const theme = check.theme('theme');

  if (naziv !== undefined) event.naziv = naziv;
  if (slug !== undefined) event.slug = slug;
  if (opensAt !== undefined) event.opensAt = opensAt;
  if (closesAt !== undefined) event.closesAt = closesAt;
  if (logoUrl !== undefined) event.logoUrl = logoUrl === null ? undefined : logoUrl;
  if (contactEmail !== undefined) event.contactEmail = contactEmail === null ? undefined : contactEmail;
  // Tema se zamjenjuje cijela; null vraća zadanu.
  if (theme !== undefined) event.theme = theme === null ? { ...DEFAULT_THEME } : theme;

  const texts = check.nested('texts');
  if (texts) {
    for (const [key, max] of [['naslov', 160], ['podnaslov', 300], ['intro', 2000], ['footer', 300]]) {
      const value = texts.text(key, { max });
      if (value !== undefined) event.set(`texts.${key}`, value);
    }
  }
  const social = check.nested('social');
  if (social) {
    for (const key of ['instagram', 'facebook', 'youtube', 'web']) {
      const value = social.url(key);
      if (value !== undefined) event.set(`social.${key}`, value === null ? undefined : value);
    }
  }
  const features = check.nested('features');
  if (features) {
    for (const key of ['waitlist', 'checkIn', 'email']) {
      const value = features.bool(key);
      if (value !== undefined) event.set(`features.${key}`, value);
    }
  }
  if (check.has('sponsorLogos')) {
    const raw = check.body.sponsorLogos;
    if (raw !== null && (!Array.isArray(raw) || raw.length > 50 || !raw.every(isObject))) check.fail('sponsorLogos', 'Neispravan popis logotipa');
    else {
      const logos = (raw || []).map((item, i) => {
        const sub = new Check(item, `sponsorLogos.${i}.`, check.errors);
        return { url: sub.url('url', { required: true }), alt: sub.text('alt', { max: 120 }) || '' };
      });
      event.sponsorLogos = logos;
    }
  }
  if (event.opensAt && event.closesAt && event.closesAt <= event.opensAt) check.fail('closesAt', 'Zatvaranje mora biti nakon otvaranja');
}

// ---------- Eventi ----------

router.get('/events', async (req, res) => {
  const filter = {};
  const organizationId = queryString(req.query, 'organizationId');
  const status = queryString(req.query, 'status');
  if (!isSuper(req.user)) filter.organization = req.user.organization;
  else if (organizationId !== undefined) {
    if (!isId(organizationId)) throw E.validation({ organizationId: 'Neispravan ID' });
    filter.organization = organizationId;
  }
  if (status !== undefined) {
    if (!STATUSES.includes(status)) throw E.validation({ status: 'Neispravna vrijednost' });
    filter.status = status;
  }
  const events = await Event.find(filter).sort({ createdAt: -1 }).lean();
  const [orgs, stats] = await Promise.all([
    Organization.find({ _id: { $in: events.map((e) => e.organization) } }).lean(),
    statsFor(req.user, events.map((e) => e._id)),
  ]);
  const orgById = new Map(orgs.map((o) => [String(o._id), o]));
  res.json({ items: events.map((e) => eventResource(e, orgById.get(String(e.organization)), stats.get(String(e._id)))) });
});

router.post('/events', admins, async (req, res) => {
  const check = new Check(req.body);
  let organization = req.user.organization;
  if (isSuper(req.user)) {
    organization = check.id('organizationId', { required: true });
    if (organization && !(await Organization.exists({ _id: organization }))) check.fail('organizationId', 'Organizacija ne postoji');
  }
  const event = new Event({ organization, status: 'draft' });
  applyEventFields(check, event, { create: true });
  check.done();
  await save(event, 'Event s tim slugom već postoji');
  res.status(201).json(await oneEvent(req.user, event));
});

router.get('/events/:id', async (req, res) => {
  const event = await getEvent(req.user, req.params.id);
  const [resource, days, sports, counts] = await Promise.all([
    oneEvent(req.user, event),
    Day.find({ event: event._id }).sort({ redoslijed: 1, _id: 1 }).lean(),
    Sport.find({ event: event._id }).sort({ redoslijed: 1, _id: 1 }).lean(),
    waitlistCounts({ event: event._id }),
  ]);
  // Zadana tema (za uređivač izgleda: boje koje event nije postavio).
  resource.defaultTheme = { ...DEFAULT_THEME };
  resource.days = days.map((day) => ({
    ...dayResource(day),
    sports: sports
      .filter((s) => String(s.day) === String(day._id))
      .map((s) => sportResource(s, counts.get(String(s._id)) || 0)),
  }));
  res.json(resource);
});

router.patch('/events/:id', admins, async (req, res) => {
  const event = await getEvent(req.user, req.params.id);
  const check = new Check(req.body);
  applyEventFields(check, event, { create: false });
  check.done();
  await save(event, 'Event s tim slugom već postoji');
  res.json(await oneEvent(req.user, event));
});

router.post('/events/:id/status', admins, async (req, res) => {
  const event = await getEvent(req.user, req.params.id);
  const check = new Check(req.body);
  const status = check.oneOf('status', STATUSES, { required: true });
  check.done();
  event.status = status;
  await save(event, 'Organizacija već ima aktivan event. Prvo arhivirajte postojeći.');
  res.json(await oneEvent(req.user, event));
});

router.post('/events/:id/duplicate', admins, async (req, res) => {
  const source = await getEvent(req.user, req.params.id);
  const check = new Check(req.body);
  const naziv = check.text('naziv', { required: true, min: 1, max: 160 });
  const slug = check.slug('slug', { required: true });
  check.done();

  const { _id, createdAt, updatedAt, __v, ...fields } = source.toObject();
  const copy = new Event({ ...fields, naziv, slug, status: 'draft' });
  await save(copy, 'Event s tim slugom već postoji');
  try {
    const [days, sports] = await Promise.all([Day.find({ event: source._id }).lean(), Sport.find({ event: source._id }).lean()]);
    const dayMap = new Map();
    for (const day of days) {
      const created = await Day.create({ event: copy._id, naziv: day.naziv, datum: day.datum, redoslijed: day.redoslijed, theme: day.theme });
      dayMap.set(String(day._id), created._id);
    }
    const rows = sports
      .filter((s) => dayMap.has(String(s.day)))
      .map((s) => ({
        event: copy._id, day: dayMap.get(String(s.day)), naziv: s.naziv, voditelj: s.voditelj, vrijeme: s.vrijeme,
        lokacija: s.lokacija, opis: s.opis, minClanovi: s.minClanovi, maxClanovi: s.maxClanovi, maxTimovi: s.maxTimovi,
        aktivan: s.aktivan, redoslijed: s.redoslijed, confirmedCount: 0, waitlistSeq: 0,
      }));
    if (rows.length) await Sport.insertMany(rows);
  } catch (err) {
    // Polovična kopija se ne ostavlja.
    await Promise.all([Sport.deleteMany({ event: copy._id }), Day.deleteMany({ event: copy._id }), copy.deleteOne()]);
    throw err;
  }
  res.status(201).json(await oneEvent(req.user, copy));
});

router.delete('/events/:id', admins, async (req, res) => {
  const event = await getEvent(req.user, req.params.id);
  if (event.status !== 'draft') throw E.conflict('Može se obrisati samo event u pripremi');
  if (await Team.exists({ event: event._id })) throw E.conflict('Event ima prijave i ne može se obrisati');
  const sports = await Sport.find({ event: event._id }).select('_id').lean();
  await Promise.all([
    Sport.deleteMany({ event: event._id }),
    Day.deleteMany({ event: event._id }),
    User.updateMany({ sports: { $in: sports.map((s) => s._id) } }, { $pull: { sports: { $in: sports.map((s) => s._id) } } }),
  ]);
  await event.deleteOne();
  publicCache.invalidate();
  res.status(204).end();
});

// ---------- Dani ----------

function applyDayFields(check, day, { create }) {
  const naziv = check.text('naziv', { required: create, min: 1, max: 80 });
  const datum = check.date('datum');
  const redoslijed = check.number('redoslijed');
  const theme = check.theme('theme');
  if (naziv !== undefined) day.naziv = naziv;
  if (datum !== undefined) day.datum = datum;
  if (redoslijed !== undefined) day.redoslijed = redoslijed;
  // theme: null (ili prazna tema) vraća dan na temu eventa.
  if (theme !== undefined) day.theme = theme === null || !Object.keys(theme).length ? undefined : theme;
}

/** PUT .../order: `ids` mora sadržavati točno sve zapise, svaki jednom. */
async function reorder(Model, filter, body) {
  const check = new Check(body);
  const ids = check.ids('ids');
  if (ids === undefined && !check.errors.ids) check.fail('ids', 'Obavezno polje');
  check.done();
  const existing = await Model.find(filter).select('_id').lean();
  const known = new Set(existing.map((d) => String(d._id)));
  if (ids.length !== known.size || !ids.every((id) => known.has(id))) {
    throw E.validation({ ids: 'Popis mora sadržavati sve stavke, svaku točno jednom' });
  }
  if (ids.length) {
    await Model.bulkWrite(ids.map((id, i) => ({ updateOne: { filter: { ...filter, _id: id }, update: { $set: { redoslijed: i } } } })));
  }
  publicCache.invalidate();
  return Model.find(filter).sort({ redoslijed: 1, _id: 1 }).lean();
}

router.post('/events/:eventId/days', admins, async (req, res) => {
  const event = await getEvent(req.user, req.params.eventId);
  const check = new Check(req.body);
  const day = new Day({ event: event._id });
  applyDayFields(check, day, { create: true });
  check.done();
  if (!check.has('redoslijed')) day.redoslijed = await Day.countDocuments({ event: event._id });
  await save(day, 'Dan s tim nazivom već postoji');
  res.status(201).json(dayResource(day));
});

router.put('/events/:eventId/days/order', admins, async (req, res) => {
  const event = await getEvent(req.user, req.params.eventId);
  const days = await reorder(Day, { event: event._id }, req.body);
  res.json({ items: days.map(dayResource) });
});

router.patch('/days/:id', admins, async (req, res) => {
  const { day } = await getDay(req.user, req.params.id);
  const check = new Check(req.body);
  applyDayFields(check, day, { create: false });
  check.done();
  await save(day, 'Dan s tim nazivom već postoji');
  res.json(dayResource(day));
});

router.delete('/days/:id', admins, async (req, res) => {
  const { day } = await getDay(req.user, req.params.id);
  if (await Sport.exists({ day: day._id })) throw E.conflict('Dan ima sportove i ne može se obrisati');
  await day.deleteOne();
  publicCache.invalidate();
  res.status(204).end();
});

// ---------- Sportovi ----------

function applySportFields(check, sport, { create }) {
  const naziv = check.text('naziv', { required: create, min: 1, max: 120 });
  if (naziv !== undefined) sport.naziv = naziv;
  for (const [key, max] of [['voditelj', 120], ['vrijeme', 200], ['lokacija', 200], ['opis', 2000]]) {
    const value = check.text(key, { max });
    if (value !== undefined) sport[key] = value;
  }
  const minClanovi = check.int('minClanovi', { min: 1, max: 50 });
  const maxClanovi = check.int('maxClanovi', { min: 1, max: 50, required: create });
  const maxTimovi = check.int('maxTimovi', { min: 0, max: 100000, required: create });
  const aktivan = check.bool('aktivan');
  const redoslijed = check.number('redoslijed');
  if (minClanovi !== undefined) sport.minClanovi = minClanovi;
  if (maxClanovi !== undefined) sport.maxClanovi = maxClanovi;
  if (maxTimovi !== undefined) sport.maxTimovi = maxTimovi;
  if (aktivan !== undefined) sport.aktivan = aktivan;
  if (redoslijed !== undefined) sport.redoslijed = redoslijed;
  if (sport.maxClanovi !== undefined && sport.maxClanovi < (sport.minClanovi ?? 1)) {
    check.fail('maxClanovi', 'Ne smije biti manje od najmanjeg broja članova');
  }
}

router.post('/days/:dayId/sports', admins, async (req, res) => {
  const { day } = await getDay(req.user, req.params.dayId);
  const check = new Check(req.body);
  const sport = new Sport({ event: day.event, day: day._id });
  applySportFields(check, sport, { create: true });
  check.done();
  if (!check.has('redoslijed')) sport.redoslijed = await Sport.countDocuments({ day: day._id });
  await save(sport, 'Sport s tim nazivom već postoji u ovom danu');
  res.status(201).json(sportResource(sport, 0));
});

router.put('/days/:dayId/sports/order', admins, async (req, res) => {
  const { day } = await getDay(req.user, req.params.dayId);
  const sports = await reorder(Sport, { day: day._id }, req.body);
  const counts = await waitlistCounts({ sport: { $in: sports.map((s) => s._id) } });
  res.json({ items: sports.map((s) => sportResource(s, counts.get(String(s._id)) || 0)) });
});

router.patch('/sports/:id', admins, async (req, res) => {
  const { sport } = await getSport(req.user, req.params.id);
  const before = { maxTimovi: sport.maxTimovi, aktivan: sport.aktivan };
  const check = new Check(req.body);
  applySportFields(check, sport, { create: false });
  check.done();
  // save() upisuje samo izmijenjena polja, pa ne dira confirmedCount ni waitlistSeq.
  await save(sport, 'Sport s tim nazivom već postoji u ovom danu');
  // Više mjesta ili ponovna aktivacija: slobodna mjesta se pune s liste čekanja (3.3).
  if (sport.maxTimovi > before.maxTimovi || (sport.aktivan && !before.aktivan)) {
    await slots.fillFromWaitlist(sport._id);
    publicCache.invalidate();
  }
  const fresh = (await Sport.findById(sport._id).lean()) || sport;
  res.json(await oneSport(fresh));
});

router.delete('/sports/:id', admins, async (req, res) => {
  const { sport } = await getSport(req.user, req.params.id);
  const refuse = () => E.conflict('Sport ima prijave i ne može se obrisati. Umjesto toga ga deaktivirajte.');

  // Prijava koja bi se upisala između provjere i brisanja: sport se prvo atomski deaktivira
  // (claimSlot i nextWaitlistSeq tada ne prolaze), keš se poništava, pa tek onda slijede provjera i brisanje.
  const before = await Sport.findOneAndUpdate({ _id: sport._id }, { $set: { aktivan: false } });
  if (!before) throw E.notFound();
  publicCache.invalidate();
  const restore = async () => {
    if (before.aktivan !== false) {
      await Sport.updateOne({ _id: sport._id }, { $set: { aktivan: true } });
      publicCache.invalidate();
      await slots.fillFromWaitlist(sport._id);
    }
  };
  try {
    if (await Team.exists({ sport: sport._id })) throw refuse();
    // Brojači se nisu smjeli promijeniti od deaktivacije: inače je neka prijava bila usred upisa
    // (mjesto zauzeto, tim još nije spremljen) i sport se ne briše.
    const deleted = await Sport.findOneAndDelete({
      _id: sport._id, aktivan: false, confirmedCount: 0, waitlistSeq: before.waitlistSeq || 0,
    });
    if (!deleted) throw refuse();
  } catch (err) {
    await restore();
    throw err;
  }
  await User.updateMany({ sports: sport._id }, { $pull: { sports: sport._id } });
  publicCache.invalidate();
  res.status(204).end();
});

module.exports = router;
