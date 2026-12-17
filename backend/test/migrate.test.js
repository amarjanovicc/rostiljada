const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { startDb, stopDb, resetDb } = require('./helpers');
const { migrate } = require('../scripts/migrate');
const { seed } = require('../scripts/seed');
const sportsData = require('../data/sportsData');
const { Organization, User, Event, Day, Sport, Team } = require('../models');

before(startDb);
after(stopDb);
beforeEach(resetDb);

const env = { ADMIN_USERNAME: 'Admin', ADMIN_PASSWORD: 'tajna-lozinka' };
const quiet = () => {};
const totalSports = Object.values(sportsData).reduce((n, day) => n + Object.keys(day).length, 0);

const legacyTeams = () => [
  { dan: 'Dan 1', sport: 'Košarka', nazivTima: 'Plavi', odgovornaOsoba: '091 111', clanovi: ['A', 'B', 'C'] },
  { dan: 'Dan 1', sport: 'Košarka', nazivTima: 'Crveni', odgovornaOsoba: '091 222', clanovi: ['D', 'E', 'F'] },
  // različit zapis istog dana i sporta
  { dan: ' dan 1 ', sport: 'KOŠARKA', nazivTima: 'Zeleni', odgovornaOsoba: '091 333', clanovi: ['G'] },
  // dupli naziv tima na istom sportu
  { dan: 'Dan 1', sport: 'Košarka', nazivTima: 'plavi ', odgovornaOsoba: '091 444', clanovi: ['H'] },
  // dupli kontakt na istom sportu
  { dan: 'Dan 1', sport: 'Košarka', nazivTima: 'Žuti', odgovornaOsoba: '091222', clanovi: ['I'] },
  { dan: 'Dan 2', sport: 'Odbojka', nazivTima: 'Plavi', odgovornaOsoba: '091 111', clanovi: ['J', 'K'] },
  // neuparivi
  { dan: 'Dan 9', sport: 'Košarka', nazivTima: 'Nigdje', odgovornaOsoba: 'x', clanovi: ['L'] },
  { dan: 'Dan 2', sport: 'Košarka', nazivTima: 'Krivi dan', odgovornaOsoba: 'y', clanovi: ['M'] },
  { dan: 'constructor', sport: 'name', nazivTima: 'Proto', odgovornaOsoba: 'z', clanovi: ['N'] },
];

const snapshot = async () => {
  const out = {};
  for (const name of ['organizations', 'users', 'events', 'days', 'sports', 'teams']) {
    out[name] = await mongoose.connection.collection(name).find().sort({ _id: 1 }).toArray();
  }
  return JSON.stringify(out);
};

test('dry-run ništa ne zapisuje, a izvještaj odgovara stvarnoj migraciji', async () => {
  await Team.collection.insertMany(legacyTeams());
  const before = await snapshot();

  const dry = await migrate({ dryRun: true, log: quiet, env });
  assert.equal(await snapshot(), before);
  assert.deepEqual(dry.created, { organizations: 1, events: 1, days: 2, sports: totalSports, users: 1 });

  const real = await migrate({ log: quiet, env });
  assert.deepEqual(real.created, dry.created);
  assert.equal(real.teams.migrated, dry.teams.migrated);
  assert.deepEqual(real.teams.unmatched, dry.teams.unmatched);
  assert.deepEqual(real.teams.withoutDuplicateGuard, dry.teams.withoutDuplicateGuard);
});

test('migracija veže stare timove, čuva neuparive i preživljava duple prijave', async () => {
  await Team.collection.insertMany(legacyTeams());
  const summary = await migrate({ log: quiet, env });

  assert.equal(summary.teams.found, 9);
  assert.equal(summary.teams.migrated, 6);
  assert.deepEqual(summary.teams.unmatched.map((t) => t.nazivTima).sort(), ['Krivi dan', 'Nigdje', 'Proto']);
  assert.deepEqual(
    summary.teams.withoutDuplicateGuard.map((t) => [t.nazivTima, t.duplo]),
    [['plavi ', ['nazivTima']], ['Žuti', ['odgovornaOsoba']]]
  );

  const org = await Organization.findOne({ slug: 'szfoi' });
  const event = await Event.findOne({ organization: org._id });
  assert.equal(event.status, 'archived');
  assert.equal(event.naziv, 'Studentska Roštiljada 2025');
  assert.equal(await Day.countDocuments({ event: event._id }), 2);
  assert.equal(await Sport.countDocuments({ event: event._id }), totalSports);
  assert.equal((await Day.findOne({ naziv: 'Dan 1' })).theme.buttonBg, '#0077b6');

  const dan1 = await Day.findOne({ naziv: 'Dan 1' });
  const kosarka = await Sport.findOne({ day: dan1._id, naziv: 'Košarka' });
  assert.equal(kosarka.maxTimovi, sportsData['Dan 1']['Košarka'].maxTimovi);
  assert.equal(kosarka.confirmedCount, 5);
  assert.equal((await Sport.findOne({ naziv: 'Odbojka' })).confirmedCount, 1);
  assert.equal((await Sport.findOne({ naziv: 'Alias' })).confirmedCount, 0);

  const zeleni = await Team.findOne({ nazivTima: 'Zeleni' });
  assert.equal(String(zeleni.sport), String(kosarka._id));
  assert.equal(String(zeleni.day), String(dan1._id));
  assert.equal(String(zeleni.event), String(event._id));
  assert.equal(zeleni.status, 'confirmed');
  assert.equal(zeleni.legacyDan, ' dan 1 ');
  assert.equal(zeleni.legacySport, 'KOŠARKA');
  assert.ok(zeleni.qrToken && zeleni.manageToken && zeleni.createdAt);
  assert.equal((await Team.collection.findOne({ _id: zeleni._id })).dan, undefined);

  const tokens = (await Team.find({ event: event._id })).map((t) => t.qrToken);
  assert.equal(new Set(tokens).size, 6);

  // neuparivi ostaju točno kakvi su bili
  const proto = await Team.collection.findOne({ nazivTima: 'Proto' });
  assert.deepEqual(
    { dan: proto.dan, sport: proto.sport, event: proto.event, status: proto.status },
    { dan: 'constructor', sport: 'name', event: undefined, status: undefined }
  );

  // migrirani timovi prolaze validaciju nove sheme
  for (const team of await Team.find({ event: event._id })) await team.validate();

  const admin = await User.findOne({ username: 'admin' }).select('+passwordHash');
  assert.equal(admin.role, 'superadmin');
  assert.notEqual(admin.passwordHash, env.ADMIN_PASSWORD);
  assert.ok(await bcrypt.compare(env.ADMIN_PASSWORD, admin.passwordHash));
});

test('drugo pokretanje ne mijenja ništa', async () => {
  await Team.collection.insertMany(legacyTeams());
  await migrate({ log: quiet, env });
  const before = await snapshot();

  const second = await migrate({ log: quiet, env });
  assert.equal(await snapshot(), before);
  assert.deepEqual(second.created, { organizations: 0, events: 0, days: 0, sports: 0, users: 0 });
  assert.equal(second.teams.migrated, 0);
  assert.equal(second.teams.unmatched.length, 3);
});

test('prijave pristigle nakon migracije ne kvare brojače pri ponovnom pokretanju', async () => {
  await Team.collection.insertMany(legacyTeams());
  await migrate({ log: quiet, env });
  const kosarka = await Sport.findOne({ naziv: 'Košarka' });
  await Sport.claimSlot(kosarka._id);

  await Team.collection.insertOne({ dan: 'Dan 2', sport: 'Odbojka', nazivTima: 'Kasni', odgovornaOsoba: '098', clanovi: ['Z'] });
  const again = await migrate({ log: quiet, env });
  assert.equal(again.teams.migrated, 1);
  assert.equal((await Sport.findOne({ naziv: 'Odbojka' })).confirmedCount, 2);
  assert.equal((await Sport.findById(kosarka._id)).confirmedCount, 6);
});

test('migracija na praznoj bazi i bez admin varijabli', async () => {
  const summary = await migrate({ log: quiet, env: {} });
  assert.equal(summary.teams.found, 0);
  assert.equal(summary.created.users, 0);
  assert.equal(await User.countDocuments(), 0);
  assert.equal(await Sport.countDocuments(), totalSports);
});

test('seed kreira demo organizaciju s aktivnim eventom i idempotentan je', async () => {
  const first = await seed({ env: {}, log: quiet });
  assert.equal(first.created, true);
  const org = await Organization.findOne({ slug: 'demo' });
  const event = await Event.findOne({ organization: org._id, status: 'active' });
  assert.ok(event.opensAt < new Date() && event.closesAt > new Date());
  assert.deepEqual((await User.find().sort({ role: 1 })).map((u) => u.role), ['orgadmin', 'superadmin', 'voditelj']);

  const second = await seed({ env: {}, log: quiet });
  assert.equal(second.created, false);
  assert.equal(await Organization.countDocuments(), 1);
});
