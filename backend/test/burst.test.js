const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const h = require('./helpers');
const config = require('../config');
const { Organization, Event, Day, Sport, Team, EmailJob } = require('../models');

// Val prijava kroz HTTP na pokrenutu aplikaciju. Baza je mongodb-memory-server na ovom računalu,
// pa izmjerena propusnost nije mjera produkcije.
const CAPACITIES = [5, 8, 12, 16, 20, 24, 32, 40];
const UNIQUE = 2400;
const DUPLICATES = 160;
// Dio prijava se šalje dvaput s istim requestId (izgubljen odgovor + ponovni pokušaj).
const isReplayed = (i) => i % 7 !== 0 && i % 10 === 3;

let base;
let agent;
let sports;
let event;
let orgadmin;

before(async () => {
  await h.startDb();
  base = new URL(await h.startApp());
  await h.resetAll();
  config.rateLimit.enabled = false; // ograničenje po IP adresi bi inače odbilo sve nakon 10. zahtjeva
  agent = new http.Agent({ keepAlive: true, maxSockets: 400 });

  const org = await Organization.create({ naziv: 'Val', slug: 'val' });
  event = await Event.create({ organization: org._id, naziv: 'Val', slug: 'val', status: 'active', features: { waitlist: true, email: true, checkIn: true } });
  const day = await Day.create({ event: event._id, naziv: 'Dan 1' });
  sports = await Sport.create(CAPACITIES.map((maxTimovi, i) => ({ event: event._id, day: day._id, naziv: `Sport ${i}`, maxClanovi: 3, maxTimovi, redoslijed: i })));
  orgadmin = await h.makeUser('val-admin', 'orgadmin', org);
});

after(async () => {
  agent.destroy();
  await h.stopApp();
  await h.stopDb();
});

function request(method, path, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);
    const req = http.request(
      { host: base.hostname, port: base.port, path: `/api${path}`, method, agent, headers: payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {} },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode, body: text ? JSON.parse(text) : null });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const teamBody = (i, sport) => ({ sportId: String(sport._id), nazivTima: `Tim ${i}`, odgovornaOsoba: `kontakt-${i}`, email: `tim${i}@primjer.hr`, clanovi: ['Ana', 'Ivo'] });

/** Invarijante koje moraju vrijediti nakon svakog vala. */
async function checkInvariants() {
  for (const [i, original] of sports.entries()) {
    const sport = await Sport.findById(original._id).lean();
    const confirmed = await Team.countDocuments({ sport: sport._id, status: 'confirmed' });
    const waiting = await Team.find({ sport: sport._id, status: 'waitlist' }).select('waitlistSeq').lean();
    assert.equal(sport.confirmedCount, confirmed, `sport ${i}: brojač odgovara stvarnom broju potvrđenih`);
    assert.ok(confirmed <= sport.maxTimovi, `sport ${i}: kapacitet nije prekoračen (${confirmed}/${sport.maxTimovi})`);
    // Dok netko čeka, sport mora biti pun: nema slobodnog mjesta uz nepraznu listu čekanja.
    if (waiting.length) assert.equal(confirmed, sport.maxTimovi, `sport ${i}: lista čekanja postoji, a sport nije pun`);
    assert.equal(new Set(waiting.map((t) => t.waitlistSeq)).size, waiting.length, `sport ${i}: waitlistSeq je jedinstven`);
    assert.ok(waiting.every((t) => Number.isInteger(t.waitlistSeq) && t.waitlistSeq >= 1));
  }
}

test(`val: ${UNIQUE + DUPLICATES} paralelnih prijava na ${CAPACITIES.length} sportova malog kapaciteta`, async () => {
  const jobs = [];
  let replays = 0;
  for (let i = 0; i < UNIQUE; i += 1) {
    const body = teamBody(i, sports[i % sports.length]);
    if (isReplayed(i)) {
      body.requestId = randomUUID();
      jobs.push({ ...body }); // druga kopija istog zahtjeva
      replays += 1;
    }
    jobs.push(body);
  }
  // Namjerni duplikati (isti naziv i kontakt na istom sportu) pomiješani u val.
  for (let i = 0; i < DUPLICATES; i += 1) jobs.push(teamBody(i * 7, sports[(i * 7) % sports.length]));
  for (let i = jobs.length - 1; i > 0; i -= 1) {
    const j = (i * 7919) % (i + 1);
    [jobs[i], jobs[j]] = [jobs[j], jobs[i]];
  }

  const started = process.hrtime.bigint();
  const results = await Promise.all(jobs.map((body) => request('POST', '/public/val/teams', body)));
  const seconds = Number(process.hrtime.bigint() - started) / 1e9;

  const byStatus = {};
  for (const r of results) byStatus[r.status] = (byStatus[r.status] || 0) + 1;
  assert.equal(results.filter((r) => r.status >= 500).length, 0, `nema 5xx: ${JSON.stringify(byStatus)}`);
  assert.deepEqual(Object.keys(byStatus).sort(), ['200', '201', '409']);
  assert.equal(byStatus[201], UNIQUE);
  assert.equal(byStatus[200], replays);
  assert.equal(byStatus[409], DUPLICATES);
  assert.ok(results.filter((r) => r.status === 409).every((r) => ['duplicate_team', 'duplicate_contact'].includes(r.body.error.code)));

  // Kapacitet: potvrđenih je po sportu točno maxTimovi, svi ostali su na listi čekanja.
  const created = results.filter((r) => r.status === 201).map((r) => r.body.team);
  // Ponovljeni zahtjevi: svi odgovori za isti requestId nose isti tim i isti manageToken.
  const byRequest = new Map();
  jobs.forEach((body, k) => {
    if (!body.requestId) return;
    if (!byRequest.has(body.requestId)) byRequest.set(body.requestId, []);
    byRequest.get(body.requestId).push(results[k]);
  });
  assert.equal(byRequest.size, replays);
  for (const group of byRequest.values()) {
    assert.equal(group.length, 2);
    assert.deepEqual(group.map((r) => r.status).sort(), [200, 201]);
    assert.equal(group[0].body.team.id, group[1].body.team.id);
    assert.equal(group[0].body.team.manageToken, group[1].body.team.manageToken);
  }
  let duplicatePositions = 0;
  for (const [i, sport] of sports.entries()) {
    const max = CAPACITIES[i];
    const mine = created.filter((t) => t.sport.id === String(sport._id));
    assert.equal(mine.filter((t) => t.status === 'confirmed').length, max, `sport ${i}: potvrđeni u odgovorima`);
    assert.equal(await Team.countDocuments({ sport: sport._id, status: 'confirmed' }), max, `sport ${i}: potvrđeni u bazi`);
    assert.equal((await Sport.findById(sport._id)).confirmedCount, max, `sport ${i}: brojač`);
    const waitingCount = UNIQUE / sports.length - max;
    assert.equal(await Team.countDocuments({ sport: sport._id, status: 'waitlist' }), waitingCount, `sport ${i}: lista čekanja`);
    assert.equal(await Team.countDocuments({ sport: sport._id, status: 'cancelled' }), 0);

    // Redni brojevi u bazi: jedinstveni; pozicije kroz admin API su točno 1..N, rastuće po waitlistSeq.
    const list = await request('GET', `/admin/events/${event._id}/teams?sportId=${sport._id}&status=waitlist&limit=500`);
    assert.equal(list.status, 401);
    const res = await h.api('GET', `/admin/events/${event._id}/teams?sportId=${sport._id}&status=waitlist&limit=500`, { token: orgadmin.token });
    assert.equal(res.body.total, waitingCount);
    assert.deepEqual(res.body.items.map((t) => t.waitlistPosition), Array.from({ length: waitingCount }, (_, k) => k + 1));
    const seqs = res.body.items.map((t) => t.waitlistSeq);
    assert.equal(new Set(seqs).size, seqs.length);
    assert.ok(seqs.every((s, k) => k === 0 || s > seqs[k - 1]), `sport ${i}: waitlistSeq strogo raste`);

    // Pozicija u samom odgovoru na prijavu je snimka trenutka (broji timove već upisane s manjim rednim brojem).
    const positions = mine.filter((t) => t.status === 'waitlist').map((t) => t.waitlistPosition);
    assert.ok(positions.every((p) => Number.isInteger(p) && p >= 1 && p <= waitingCount), `sport ${i}: pozicije u odgovorima su u rasponu`);
    duplicatePositions += positions.length - new Set(positions).size;
  }
  assert.equal(await Team.countDocuments({ event: event._id }), UNIQUE);
  assert.equal(new Set(created.map((t) => t.qrToken)).size, UNIQUE);
  assert.equal(new Set(created.map((t) => t.manageToken)).size, UNIQUE);
  // Email se ne šalje u zahtjevu: za svaku uspješnu prijavu postoji točno jedan posao na čekanju.
  assert.equal(await EmailJob.countDocuments({ status: 'pending' }), UNIQUE);
  await checkInvariants();

  console.log(
    `[val] ${jobs.length} zahtjeva u ${seconds.toFixed(2)} s = ${Math.round(jobs.length / seconds)} zahtjeva/s ` +
      `(${Math.round((jobs.length / seconds) * 60)} u minuti), 201: ${byStatus[201]}, 200 (ponovljeni): ${byStatus[200]}, 409: ${byStatus[409]}, 5xx: 0; ` +
      `pozicije u odgovorima koje su se poklopile pod paralelnim upisom: ${duplicatePositions}. ` +
      'Mjereno na bazi u memoriji (mongodb-memory-server) na ovom računalu.'
  );
});

test('val: odustajanja i nove prijave istovremeno ne ostavljaju slobodno mjesto uz listu čekanja', async () => {
  const confirmed = await Team.find({ event: event._id, status: 'confirmed' }).select('manageToken sport').lean();
  const cancels = confirmed.filter((_, i) => i % 2 === 0);
  const jobs = [
    ...cancels.map((t) => () => request('POST', `/public/manage/${t.manageToken}/cancel`)),
    // Svako odustajanje ponovljeno (idempotentnost pod paralelnim zahtjevima).
    ...cancels.map((t) => () => request('POST', `/public/manage/${t.manageToken}/cancel`)),
    ...Array.from({ length: 400 }, (_, i) => () => request('POST', '/public/val/teams', teamBody(100000 + i, sports[i % sports.length]))),
  ];
  for (let i = jobs.length - 1; i > 0; i -= 1) {
    const j = (i * 104729) % (i + 1);
    [jobs[i], jobs[j]] = [jobs[j], jobs[i]];
  }
  const results = await Promise.all(jobs.map((run) => run()));
  assert.equal(results.filter((r) => r.status >= 500).length, 0);
  assert.ok(results.every((r) => r.status === 200 || r.status === 201));
  assert.equal(await Team.countDocuments({ event: event._id, status: 'cancelled' }), cancels.length);
  await checkInvariants();
  for (const [i, sport] of sports.entries()) {
    assert.equal(await Team.countDocuments({ sport: sport._id, status: 'confirmed' }), CAPACITIES[i], `sport ${i} je opet pun`);
  }
});

test('val: prazna lista čekanja, odustajanja i prijave na zadnja mjesta', async () => {
  // Sport s malo mjesta i bez liste čekanja na početku: prijave i odustajanja se utrkuju oko zadnjeg mjesta.
  const day = await Day.findOne({ event: event._id });
  const sport = await Sport.create({ event: event._id, day: day._id, naziv: 'Utrka', maxClanovi: 3, maxTimovi: 10 });
  require('../lib/publicCache').invalidate();
  sports.push(sport);
  CAPACITIES.push(10);
  for (let round = 0; round < 6; round += 1) {
    const current = await Team.find({ sport: sport._id, status: 'confirmed' }).select('manageToken').lean();
    const jobs = [
      ...current.map((t) => () => request('POST', `/public/manage/${t.manageToken}/cancel`)),
      ...Array.from({ length: 14 }, (_, i) => () => request('POST', '/public/val/teams', teamBody(200000 + round * 100 + i, sport))),
    ];
    const results = await Promise.all(jobs.map((run) => run()));
    assert.ok(results.every((r) => r.status === 200 || r.status === 201), `runda ${round}`);
    await checkInvariants();
  }
  assert.equal(mongoose.connection.readyState, 1);
});
