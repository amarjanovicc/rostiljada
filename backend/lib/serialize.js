const { DEFAULT_THEME } = require('../models/theme');
const { THEME_KEYS } = require('./validate');

const id = (value) => (value == null ? null : String(value._id || value));
const iso = (value) => (value ? new Date(value).toISOString() : null);
const orNull = (value) => (value === undefined || value === '' ? null : value);

/** Samo postavljeni ključevi teme (bez praznih vrijednosti). */
function cleanTheme(theme) {
  const out = {};
  if (!theme) return out;
  for (const key of THEME_KEYS) if (theme[key]) out[key] = theme[key];
  return out;
}

/** Tema eventa s popunjenim zadanim vrijednostima. */
const eventTheme = (event) => ({ ...DEFAULT_THEME, ...cleanTheme(event && event.theme) });
/** Tema dana: dan nadjačava event, event nadjačava DEFAULT_THEME. */
const dayTheme = (event, day) => ({ ...eventTheme(event), ...cleanTheme(day && day.theme) });

const orgRef = (org) => (org ? { id: id(org), naziv: org.naziv, slug: org.slug } : null);

function organizationResource(org) {
  return { id: id(org), naziv: org.naziv, slug: org.slug, createdAt: iso(org.createdAt), updatedAt: iso(org.updatedAt) };
}

/** Korisnik u odgovoru na login i /auth/me. */
function sessionUser(user, org) {
  return {
    id: id(user),
    username: user.username,
    role: user.role,
    organization: orgRef(org),
    sports: (user.sports || []).map(String),
  };
}

function userResource(user, org) {
  return { ...sessionUser(user, org), aktivan: user.aktivan !== false, createdAt: iso(user.createdAt) };
}

function social(value) {
  const s = value || {};
  return { instagram: orNull(s.instagram), facebook: orNull(s.facebook), youtube: orNull(s.youtube), web: orNull(s.web) };
}

function texts(value) {
  const t = value || {};
  return { naslov: t.naslov || '', podnaslov: t.podnaslov || '', intro: t.intro || '', footer: t.footer || '' };
}

function features(value) {
  const f = value || {};
  return { waitlist: f.waitlist !== false, checkIn: f.checkIn === true, email: f.email === true };
}

const sponsorLogos = (list) => (list || []).map((logo) => ({ url: logo.url, alt: logo.alt || '' }));

/** Zajednička polja eventa (javni i admin odgovor). */
function eventFields(event) {
  return {
    id: id(event),
    naziv: event.naziv,
    slug: event.slug,
    opensAt: iso(event.opensAt),
    closesAt: iso(event.closesAt),
    texts: texts(event.texts),
    theme: eventTheme(event),
    logoUrl: orNull(event.logoUrl),
    sponsorLogos: sponsorLogos(event.sponsorLogos),
    social: social(event.social),
    contactEmail: orNull(event.contactEmail),
    features: features(event.features),
  };
}

const EMPTY_STATS = Object.freeze({ confirmed: 0, waitlist: 0, cancelled: 0, checkedIn: 0 });

function eventResource(event, org, stats) {
  return {
    ...eventFields(event),
    status: event.status,
    organization: orgRef(org),
    stats: { ...EMPTY_STATS, ...(stats || {}) },
    createdAt: iso(event.createdAt),
    updatedAt: iso(event.updatedAt),
  };
}

function dayResource(day) {
  const theme = cleanTheme(day.theme);
  return {
    id: id(day),
    event: id(day.event),
    naziv: day.naziv,
    datum: iso(day.datum),
    redoslijed: day.redoslijed || 0,
    // null: dan nema svoju temu i koristi temu eventa.
    theme: Object.keys(theme).length ? theme : null,
    createdAt: iso(day.createdAt),
    updatedAt: iso(day.updatedAt),
  };
}

/** Polja sporta koja vidi javnost. */
function publicSport(sport, waitlistCount = 0) {
  return {
    id: id(sport),
    naziv: sport.naziv,
    voditelj: sport.voditelj || '',
    vrijeme: sport.vrijeme || '',
    lokacija: sport.lokacija || '',
    opis: sport.opis || '',
    minClanovi: sport.minClanovi ?? 1,
    maxClanovi: sport.maxClanovi,
    maxTimovi: sport.maxTimovi,
    confirmedCount: sport.confirmedCount || 0,
    waitlistCount,
    full: (sport.confirmedCount || 0) >= sport.maxTimovi,
  };
}

function sportResource(sport, waitlistCount = 0) {
  return {
    ...publicSport(sport, waitlistCount),
    event: id(sport.event),
    day: id(sport.day),
    aktivan: sport.aktivan !== false,
    redoslijed: sport.redoslijed || 0,
    createdAt: iso(sport.createdAt),
    updatedAt: iso(sport.updatedAt),
  };
}

/** Admin resurs tima: bez manageToken, nazivKey i kontaktKey. */
function teamResource(team, sport, day, waitlistPosition = null) {
  return {
    id: id(team),
    event: id(team.event),
    sport: sport ? { id: id(sport), naziv: sport.naziv } : { id: id(team.sport), naziv: null },
    day: day ? { id: id(day), naziv: day.naziv } : { id: id(team.day), naziv: null },
    nazivTima: team.nazivTima,
    odgovornaOsoba: team.odgovornaOsoba,
    email: orNull(team.email),
    clanovi: [...(team.clanovi || [])],
    status: team.status,
    waitlistSeq: team.waitlistSeq ?? null,
    waitlistPosition,
    qrToken: team.qrToken || null,
    checkedInAt: iso(team.checkedInAt),
    cancelledAt: iso(team.cancelledAt),
    legacyDan: orNull(team.legacyDan),
    legacySport: orNull(team.legacySport),
    createdAt: iso(team.createdAt),
    updatedAt: iso(team.updatedAt),
  };
}

/** Tim kako ga vidi onaj tko ga je prijavio (odgovor na prijavu i tajni link). */
function ownTeam(team, sport, day, waitlistPosition = null) {
  return {
    id: id(team),
    status: team.status,
    waitlistPosition,
    nazivTima: team.nazivTima,
    odgovornaOsoba: team.odgovornaOsoba,
    email: orNull(team.email),
    clanovi: [...(team.clanovi || [])],
    sport: { id: id(sport), naziv: sport.naziv, vrijeme: sport.vrijeme || '', lokacija: sport.lokacija || '' },
    day: { id: id(day), naziv: day.naziv, datum: iso(day.datum) },
    qrToken: team.qrToken,
    manageToken: team.manageToken,
    checkedInAt: iso(team.checkedInAt),
    createdAt: iso(team.createdAt),
  };
}

module.exports = {
  id, iso, orNull, cleanTheme, eventTheme, dayTheme, orgRef, organizationResource, sessionUser, userResource,
  eventFields, eventResource, dayResource, publicSport, sportResource, teamResource, ownTeam, EMPTY_STATS,
};
