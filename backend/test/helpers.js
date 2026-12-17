// Testovi ne smiju ovisiti o .env: tajna za JWT je testna, a emailovi se nikad ne šalju.
process.env.JWT_SECRET = 'test-secret-koji-se-koristi-samo-u-testovima';
process.env.RESEND_API_KEY = '';

const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { MongoMemoryServer } = require('mongodb-memory-server');
const models = require('../models');

let server;

// Testovi rade isključivo na privremenoj bazi u memoriji, nikad na MONGO_URI iz .env.
async function startDb() {
  server = await MongoMemoryServer.create();
  await mongoose.connect(server.getUri(), { dbName: 'test', maxPoolSize: 50 });
}

async function stopDb() {
  await mongoose.disconnect();
  if (server) await server.stop();
}

async function resetDb() {
  await mongoose.connection.dropDatabase();
  for (const model of Object.values(models)) await model.createIndexes();
}

async function fixture({ maxTimovi = 16, maxClanovi = 4 } = {}) {
  const { Organization, Event, Day, Sport } = models;
  const org = await Organization.create({ naziv: 'Test org', slug: 'test-org' });
  const event = await Event.create({ organization: org._id, naziv: 'Test event', slug: 'test-event', status: 'active' });
  const day = await Day.create({ event: event._id, naziv: 'Dan 1' });
  const sport = await Sport.create({ event: event._id, day: day._id, naziv: 'Košarka', maxClanovi, maxTimovi });
  return { org, event, day, sport };
}

// ---------- HTTP ----------

let httpServer;
let base;

/** Pokreće aplikaciju na slobodnom portu. Ograničenje zahtjeva je u testovima isključeno osim gdje se izričito uključi. */
async function startApp() {
  const config = require('../config');
  config.rateLimit.enabled = false;
  config.bcryptRounds = 4;
  const app = require('../api/server');
  httpServer = app.listen(0);
  await new Promise((resolve) => httpServer.once('listening', resolve));
  base = `http://127.0.0.1:${httpServer.address().port}`;
  return base;
}

async function stopApp() {
  if (httpServer) {
    httpServer.closeAllConnections();
    await new Promise((resolve) => httpServer.close(resolve));
  }
}

/** Čisti bazu, javni keš i brojače ograničenja zahtjeva. */
async function resetAll() {
  await resetDb();
  require('../lib/publicCache').invalidate();
  require('../lib/rateLimit').reset();
}

/** Zahtjev prema API-ju. Vraća { status, body, headers, text }. */
async function api(method, path, { token, body, headers } = {}) {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, body: json, text, headers: res.headers };
}

const PASSWORD = 'lozinka-123';

/** Kreira korisnika i vraća ga zajedno s važećim tokenom. */
async function makeUser(username, role, organization, sports = []) {
  const { signToken } = require('../middleware/authenticate');
  const user = await models.User.create({
    username,
    passwordHash: await bcrypt.hash(PASSWORD, 4),
    role,
    organization: organization ? organization._id || organization : null,
    sports,
  });
  return { user, token: signToken(user), id: String(user._id) };
}

/**
 * Dvije organizacije s aktivnim eventom i svim ulogama:
 * org A: dva dana, sportovi kosarka (dan 1), tenis (dan 1), odbojka (dan 2); voditelj ima samo košarku.
 */
async function world({ maxTimovi = 2, features = {} } = {}) {
  const { Organization, Event, Day, Sport } = models;
  const org = await Organization.create({ naziv: 'Org A', slug: 'org-a' });
  const event = await Event.create({
    organization: org._id, naziv: 'Turnir A', slug: 'turnir-a', status: 'active',
    features: { waitlist: true, checkIn: true, email: false, ...features },
  });
  const dan1 = await Day.create({ event: event._id, naziv: 'Dan 1', redoslijed: 0, datum: new Date('2027-05-27T00:00:00Z'), theme: { bg: '#e6f7ff' } });
  const dan2 = await Day.create({ event: event._id, naziv: 'Dan 2', redoslijed: 1 });
  const kosarka = await Sport.create({ event: event._id, day: dan1._id, naziv: 'Košarka', vrijeme: '15h', lokacija: 'Teren', minClanovi: 2, maxClanovi: 4, maxTimovi, redoslijed: 0 });
  const tenis = await Sport.create({ event: event._id, day: dan1._id, naziv: 'Tenis', minClanovi: 1, maxClanovi: 1, maxTimovi, redoslijed: 1 });
  const odbojka = await Sport.create({ event: event._id, day: dan2._id, naziv: 'Odbojka', minClanovi: 2, maxClanovi: 6, maxTimovi, redoslijed: 0 });

  const orgB = await Organization.create({ naziv: 'Org B', slug: 'org-b' });
  const eventB = await Event.create({ organization: orgB._id, naziv: 'Turnir B', slug: 'turnir-b', status: 'active', features: { checkIn: true } });
  const danB = await Day.create({ event: eventB._id, naziv: 'Dan 1' });
  const sportB = await Sport.create({ event: eventB._id, day: danB._id, naziv: 'Šah', maxClanovi: 2, maxTimovi: 5 });

  const superadmin = await makeUser('super', 'superadmin', null);
  const orgadmin = await makeUser('admin-a', 'orgadmin', org);
  const voditelj = await makeUser('vod-a', 'voditelj', org, [kosarka._id]);
  const other = await makeUser('admin-b', 'orgadmin', orgB);
  return { org, event, dan1, dan2, kosarka, tenis, odbojka, orgB, eventB, danB, sportB, superadmin, orgadmin, voditelj, other };
}

let counter = 0;
/** Tijelo prijave tima s jedinstvenim nazivom i kontaktom. */
function signupBody(sport, extra = {}) {
  counter += 1;
  const members = Array.from({ length: sport.minClanovi || 1 }, (_, i) => `Član ${i + 1}`);
  return { sportId: String(sport._id), nazivTima: `Tim ${counter}`, odgovornaOsoba: `091 000 ${1000 + counter}`, clanovi: members, ...extra };
}

/** Prijavljuje tim preko javnog API-ja i vraća `team` iz odgovora. */
async function signup(slug, sport, extra) {
  const res = await api('POST', `/public/${slug}/teams`, { body: signupBody(sport, extra) });
  if (res.status !== 201) throw new Error(`Prijava nije uspjela: ${res.status} ${res.text}`);
  return res.body.team;
}

module.exports = {
  startDb, stopDb, resetDb, fixture, startApp, stopApp, resetAll, api, makeUser, world, signupBody, signup, PASSWORD,
  baseUrl: () => base,
};
