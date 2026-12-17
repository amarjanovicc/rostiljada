const { Organization, Event, Day, Sport, Team } = require('../models');
const { E } = require('./errors');
const { isId } = require('./validate');

// Doseg uloga (docs/API.md, 4). Sve što korisnik ne smije vidjeti vraća 404, ne 403.
const isSuper = (user) => user.role === 'superadmin';
const isVoditelj = (user) => user.role === 'voditelj';
const inOrg = (user, orgId) => isSuper(user) || (user.organization != null && String(user.organization) === String(orgId));
const hasSport = (user, sportId) => !isVoditelj(user) || (user.sports || []).some((s) => String(s) === String(sportId));

async function getOrganization(user, id) {
  if (!isId(id) || !inOrg(user, id)) throw E.notFound();
  const org = await Organization.findById(id);
  if (!org) throw E.notFound();
  return org;
}

async function getEvent(user, id) {
  if (!isId(id)) throw E.notFound();
  const event = await Event.findById(id);
  if (!event || !inOrg(user, event.organization)) throw E.notFound();
  return event;
}

async function getDay(user, id) {
  if (!isId(id)) throw E.notFound();
  const day = await Day.findById(id);
  if (!day) throw E.notFound();
  const event = await getEvent(user, String(day.event));
  return { day, event };
}

async function getSport(user, id) {
  if (!isId(id)) throw E.notFound();
  const sport = await Sport.findById(id);
  if (!sport) throw E.notFound();
  const event = await getEvent(user, String(sport.event));
  return { sport, event };
}

/** Provjerava doseg nad već učitanim timom: organizacija eventa i, za voditelja, dodijeljeni sportovi. */
async function scopeTeam(user, team) {
  if (!team || !team.event || !team.sport) throw E.notFound();
  if (!hasSport(user, team.sport)) throw E.notFound();
  const event = await Event.findById(team.event);
  if (!event || !inOrg(user, event.organization)) throw E.notFound();
  return { team, event };
}

async function getTeam(user, id) {
  if (!isId(id)) throw E.notFound();
  // Filter po `event` isključuje stare, nemigrirane dokumente.
  const team = await Team.findOne({ _id: id, event: { $ne: null } });
  return scopeTeam(user, team);
}

module.exports = { isSuper, isVoditelj, inOrg, hasSport, getOrganization, getEvent, getDay, getSport, getTeam, scopeTeam };
