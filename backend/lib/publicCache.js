const config = require('../config');
const { Organization, Event, Day, Sport, Team } = require('../models');
const { SLUG_RE } = require('../models/Organization');
const { eventFields, dayTheme, publicSport, iso, id } = require('./serialize');

// Keš javne konfiguracije po slugu organizacije (docs/API.md, 3.5). Koristi ga i prijava tima,
// pa pod valom prijava nema čitanja konfiguracije iz baze za svaki zahtjev.
const cache = new Map();
const MAX_ENTRIES = 500;

async function load(slug) {
  const org = await Organization.findOne({ slug }).lean();
  if (!org) return null;
  const organization = { naziv: org.naziv, slug: org.slug };
  const event = await Event.findOne({ organization: org._id, status: 'active' }).lean();
  if (!event) return { org, organization, event: null, eventPublic: null, days: [], sports: new Map() };

  const [days, sports, waitlist] = await Promise.all([
    Day.find({ event: event._id }).sort({ redoslijed: 1, _id: 1 }).lean(),
    Sport.find({ event: event._id }).sort({ redoslijed: 1, _id: 1 }).lean(),
    Team.aggregate([{ $match: { event: event._id, status: 'waitlist' } }, { $group: { _id: '$sport', n: { $sum: 1 } } }]),
  ]);
  const waitlistCount = new Map(waitlist.map((w) => [String(w._id), w.n]));
  const dayById = new Map(days.map((d) => [String(d._id), d]));

  // Za prijavu: svi sportovi eventa (i neaktivni, da se mogu odbiti) s pripadnim danom.
  const sportMap = new Map();
  for (const sport of sports) {
    const day = dayById.get(String(sport.day));
    if (day) sportMap.set(String(sport._id), { sport, day });
  }

  const publicDays = days.map((day) => ({
    id: id(day),
    naziv: day.naziv,
    datum: iso(day.datum),
    theme: dayTheme(event, day),
    sports: sports
      .filter((s) => s.aktivan !== false && String(s.day) === String(day._id))
      .map((s) => publicSport(s, waitlistCount.get(String(s._id)) || 0)),
  }));

  return { org, organization, event, eventPublic: eventFields(event), days: publicDays, sports: sportMap };
}

/** Vraća konfiguraciju organizacije ili null ako slug ne postoji. Rezultat je star najviše 2 sekunde. */
function get(rawSlug) {
  const slug = typeof rawSlug === 'string' ? rawSlug.toLowerCase() : '';
  if (!SLUG_RE.test(slug)) return Promise.resolve(null);
  const now = Date.now();
  const hit = cache.get(slug);
  if (hit && hit.expires > now) return hit.promise;

  if (cache.size >= MAX_ENTRIES) cache.clear();
  const entry = { expires: now + config.publicCacheTtlMs, promise: load(slug) };
  cache.set(slug, entry);
  // Neuspjelo čitanje se ne kešira.
  entry.promise.catch(() => {
    if (cache.get(slug) === entry) cache.delete(slug);
  });
  return entry.promise;
}

/** Poziva se nakon svake admin izmjene organizacije, eventa, dana ili sporta. */
function invalidate() {
  cache.clear();
}

/** upcoming | open | closed prema serverskom satu. */
function registrationState(event, now = Date.now()) {
  if (event.opensAt && now < new Date(event.opensAt).getTime()) return 'upcoming';
  if (event.closesAt && now >= new Date(event.closesAt).getTime()) return 'closed';
  return 'open';
}

module.exports = { get, invalidate, registrationState };
