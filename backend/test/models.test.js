const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startDb, stopDb, resetDb, fixture } = require('./helpers');
const { Organization, User, Event, Sport, Team } = require('../models');

before(startDb);
after(stopDb);
beforeEach(resetDb);

const teamData = (f, extra = {}) => ({
  event: f.event._id,
  day: f.day._id,
  sport: f.sport._id,
  nazivTima: 'Plavi',
  odgovornaOsoba: '091 111 2222',
  clanovi: ['Ana', 'Ivo'],
  ...extra,
});

test('atomski brojač: 200 paralelnih zahtjeva ne prelazi maxTimovi', async () => {
  const { sport } = await fixture({ maxTimovi: 16 });
  const results = await Promise.all(Array.from({ length: 200 }, () => Sport.claimSlot(sport._id)));
  assert.equal(results.filter(Boolean).length, 16);
  assert.equal((await Sport.findById(sport._id)).confirmedCount, 16);

  await Sport.releaseSlot(sport._id);
  assert.equal((await Sport.findById(sport._id)).confirmedCount, 15);
  assert.ok(await Sport.claimSlot(sport._id));
  assert.equal(await Sport.claimSlot(sport._id), null);
});

test('claimSlot odbija neaktivan sport i sport s maxTimovi 0; releaseSlot ne ide ispod nule', async () => {
  const { sport, event, day } = await fixture({ maxTimovi: 0 });
  assert.equal(await Sport.claimSlot(sport._id), null);
  assert.equal(await Sport.releaseSlot(sport._id), null);
  const off = await Sport.create({ event: event._id, day: day._id, naziv: 'Alias', maxClanovi: 2, maxTimovi: 5, aktivan: false });
  assert.equal(await Sport.claimSlot(off._id), null);
});

test('nextWaitlistSeq pod paralelnim zahtjevima daje jedinstvene redne brojeve', async () => {
  const { sport } = await fixture();
  const seqs = await Promise.all(Array.from({ length: 50 }, () => Sport.nextWaitlistSeq(sport._id)));
  assert.equal(new Set(seqs).size, 50);
  assert.equal(Math.max(...seqs), 50);
});

test('jedinstveni indeksi odbijaju duplu prijavu istog naziva ili kontakta na isti sport', async () => {
  const f = await fixture();
  await Team.create(teamData(f));

  await assert.rejects(
    Team.create(teamData(f, { nazivTima: '  PLAVI ', odgovornaOsoba: '099 000 0000' })),
    (err) => Team.duplicateField(err) === 'nazivTima'
  );
  await assert.rejects(
    Team.create(teamData(f, { nazivTima: 'Crveni', odgovornaOsoba: '0911112222' })),
    (err) => Team.duplicateField(err) === 'odgovornaOsoba'
  );
  assert.equal(await Team.countDocuments(), 1);
});

test('paralelne duple prijave: prolazi točno jedna', async () => {
  const f = await fixture();
  const results = await Promise.allSettled(Array.from({ length: 20 }, () => Team.create(teamData(f))));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
});

test('isti naziv smije na drugi sport, i ponovno nakon storniranja', async () => {
  const f = await fixture();
  const other = await Sport.create({ event: f.event._id, day: f.day._id, naziv: 'Alias', maxClanovi: 2, maxTimovi: 5 });
  const first = await Team.create(teamData(f));
  await Team.create(teamData(f, { sport: other._id }));

  first.status = 'cancelled';
  await first.save();
  const raw = await Team.collection.findOne({ _id: first._id });
  assert.equal('nazivKey' in raw, false);
  assert.equal('kontaktKey' in raw, false);

  const again = await Team.create(teamData(f));
  assert.equal(again.status, 'confirmed');
});

test('tim dobiva jedinstvene tokene i validira članove', async () => {
  const f = await fixture();
  const a = await Team.create(teamData(f));
  const b = await Team.create(teamData(f, { nazivTima: 'Crveni', odgovornaOsoba: 'b@x.hr' }));
  assert.ok(a.qrToken.length >= 16 && a.manageToken.length >= 24);
  assert.notEqual(a.qrToken, b.qrToken);
  assert.notEqual(a.manageToken, b.manageToken);

  await assert.rejects(Team.create(teamData(f, { nazivTima: 'X', odgovornaOsoba: 'x', clanovi: [] })), /ValidationError/);
  await assert.rejects(Team.create(teamData(f, { nazivTima: 'Y', odgovornaOsoba: 'y', clanovi: ['Ana', '   '] })), /ValidationError/);
  await assert.rejects(Team.create(teamData(f, { nazivTima: 'Z', odgovornaOsoba: 'z', email: 'nije-email' })), /ValidationError/);
});

test('najviše jedan aktivan event po organizaciji', async () => {
  const { org } = await fixture();
  await assert.rejects(
    Event.create({ organization: org._id, naziv: 'Drugi', slug: 'drugi', status: 'active' }),
    (err) => err.code === 11000
  );
  await Event.create({ organization: org._id, naziv: 'Skica', slug: 'skica', status: 'draft' });
  await Event.create({ organization: org._id, naziv: 'Arhiva', slug: 'arhiva', status: 'archived' });

  const other = await Organization.create({ naziv: 'Druga', slug: 'druga' });
  await Event.create({ organization: other._id, naziv: 'Njihov', slug: 'njihov', status: 'active' });
});

test('slug organizacije i korisničko ime su jedinstveni; uloga određuje organizaciju', async () => {
  const { org } = await fixture();
  await assert.rejects(Organization.create({ naziv: 'Kopija', slug: 'test-org' }), (err) => err.code === 11000);
  await assert.rejects(Organization.create({ naziv: 'Loš', slug: 'Ne Valja!' }), /ValidationError/);

  await User.create({ username: 'Root', passwordHash: 'x', role: 'superadmin' });
  await assert.rejects(User.create({ username: 'root', passwordHash: 'x', role: 'superadmin' }), (err) => err.code === 11000);
  await assert.rejects(User.create({ username: 'bez-org', passwordHash: 'x', role: 'orgadmin' }), /ValidationError/);
  await assert.rejects(User.create({ username: 'super-org', passwordHash: 'x', role: 'superadmin', organization: org._id }), /ValidationError/);
  await User.create({ username: 'vod', passwordHash: 'x', role: 'voditelj', organization: org._id });
  assert.equal((await User.findOne({ username: 'vod' })).passwordHash, undefined);
});

test('sport: maxClanovi ne smije biti manji od minClanovi', async () => {
  const { event, day } = await fixture();
  await assert.rejects(
    Sport.create({ event: event._id, day: day._id, naziv: 'Uže', minClanovi: 5, maxClanovi: 3, maxTimovi: 4 }),
    /ValidationError/
  );
});
