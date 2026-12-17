const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { EmailJob, Team } = require('../models');
const { createEmailWorker } = require('../services/emailWorker');

let f;
let team;
before(h.startDb);
after(h.stopDb);
beforeEach(async () => {
  await h.resetDb();
  f = await h.fixture();
  team = await Team.create({
    event: f.event._id, day: f.day._id, sport: f.sport._id, nazivTima: 'Plavi <b>', odgovornaOsoba: '091', email: 'tim@primjer.hr', clanovi: ['Ana'],
  });
});

const job = (extra = {}) => EmailJob.create({ team: team._id, event: f.event._id, type: 'confirmed', to: 'tim@primjer.hr', ...extra });

function fakeFetch(responses = []) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    const next = responses.shift() || { ok: true, status: 200 };
    if (next instanceof Error) throw next;
    return { ok: next.ok, status: next.status, text: async () => next.body || '' };
  };
  return { impl, calls };
}

const worker = (options = {}) =>
  createEmailWorker({ apiKey: 'kljuc', from: 'Prijave <prijave@primjer.hr>', publicUrl: 'https://prijave.primjer.hr/', log: () => {}, sleep: async () => {}, ...options });

test('bez RESEND_API_KEY: ništa se ne šalje, sadržaj ide u log, posao je sent', async () => {
  const logs = [];
  const { impl, calls } = fakeFetch();
  const w = worker({ apiKey: '', fetchImpl: impl, log: (line) => logs.push(line) });
  const j = await job();
  assert.equal(await w.tick(), 1);
  assert.equal(calls.length, 0);
  const done = await EmailJob.findById(j._id);
  assert.equal(done.status, 'sent');
  assert.ok(done.sentAt);
  const text = logs.join('\n');
  for (const part of ['Plavi <b>', 'Košarka', 'Dan 1', 'potvrđena', `https://prijave.primjer.hr/test-org/p/${team.qrToken}`, `https://prijave.primjer.hr/test-org/prijava/${team.manageToken}`]) {
    assert.ok(text.includes(part), part);
  }
});

test('s ključem: poziva Resend HTTP API s ispravnim zaglavljima i sadržajem', async () => {
  const { impl, calls } = fakeFetch();
  const j = await job({ type: 'waitlist' });
  await worker({ fetchImpl: impl }).tick();
  assert.equal(calls.length, 1);
  const { url, init, body } = calls[0];
  assert.equal(url, 'https://api.resend.com/emails');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers.Authorization, 'Bearer kljuc');
  assert.equal(init.headers['Idempotency-Key'], `email-job-${j._id}`);
  assert.equal(body.from, 'Prijave <prijave@primjer.hr>');
  assert.deepEqual(body.to, ['tim@primjer.hr']);
  assert.match(body.subject, /listi ste čekanja/);
  assert.ok(body.text.includes(`/test-org/p/${team.qrToken}`));
  assert.ok(body.text.includes(`/test-org/prijava/${team.manageToken}`));
  // Vrijednosti koje je unio korisnik su u HTML-u escapirane.
  assert.ok(body.html.includes('Plavi &lt;b&gt;'));
  assert.equal(body.html.includes('Plavi <b>'), false);
  assert.equal((await EmailJob.findById(j._id)).status, 'sent');
});

test('neuspjeh: attempts raste, odgoda je eksponencijalna, nakon 5 pokušaja failed', async () => {
  const { impl, calls } = fakeFetch(Array.from({ length: 5 }, (_, i) => (i === 1 ? new Error('mreža') : { ok: false, status: 500, body: 'greška servisa' })));
  const w = worker({ fetchImpl: impl, baseDelayMs: 1000 });
  const j = await job();
  const delays = [];
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const before = Date.now();
    assert.equal(await w.tick(), 1);
    const current = await EmailJob.findById(j._id);
    assert.equal(current.attempts, attempt);
    assert.equal(current.status, attempt < 5 ? 'pending' : 'failed');
    assert.ok(current.lastError);
    delays.push(current.nextAttemptAt.getTime() - before);
    // Dok odgoda ne istekne, posao se ne uzima.
    assert.equal(await w.tick(), 0);
    await EmailJob.updateOne({ _id: j._id, status: 'pending' }, { nextAttemptAt: new Date() });
  }
  assert.equal(calls.length, 5);
  for (let i = 1; i < 4; i += 1) assert.ok(delays[i] > delays[i - 1] * 1.5, `odgoda raste: ${delays}`);
  assert.match((await EmailJob.findById(j._id)).lastError, /Resend 500/);
  assert.equal(await w.tick(), 0);
});

test('uspjeh nakon neuspjeha označava posao kao sent', async () => {
  const { impl } = fakeFetch([{ ok: false, status: 429, body: 'previše' }, { ok: true, status: 200 }]);
  const w = worker({ fetchImpl: impl });
  const j = await job();
  await w.tick();
  await EmailJob.updateOne({ _id: j._id }, { nextAttemptAt: new Date() });
  await w.tick();
  const done = await EmailJob.findById(j._id);
  assert.equal(done.status, 'sent');
  assert.equal(done.attempts, 1);
});

test('atomsko preuzimanje: paralelni radnici isti posao šalju jednom', async () => {
  const { impl, calls } = fakeFetch();
  await job();
  const workers = Array.from({ length: 10 }, () => worker({ fetchImpl: impl }));
  const results = await Promise.all(workers.map((w) => w.processOne()));
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(calls.length, 1);
});

test('brzina slanja: jedan prolaz šalje najviše ratePerSecond * interval, s razmakom između emailova', async () => {
  const { impl, calls } = fakeFetch();
  for (let i = 0; i < 7; i += 1) await job({ to: `t${i}@x.hr` });
  const sleeps = [];
  const w = worker({ fetchImpl: impl, ratePerSecond: 2, intervalMs: 2000, sleep: async (ms) => sleeps.push(ms) });
  assert.equal(await w.tick(), 4);
  assert.equal(calls.length, 4);
  assert.equal(sleeps.length, 3);
  assert.ok(sleeps.every((ms) => ms > 400 && ms <= 500), `razmaci: ${sleeps}`);
  assert.equal(await EmailJob.countDocuments({ status: 'pending' }), 3);
  assert.equal(await w.tick(), 3);
});

test('posao bez tima je failed; zaostali sending se vraća u red; budući poslovi čekaju', async () => {
  const { impl, calls } = fakeFetch();
  const w = worker({ fetchImpl: impl });
  const orphan = await job({ team: f.sport._id });
  assert.equal(await w.tick(), 1);
  assert.equal((await EmailJob.findById(orphan._id)).status, 'failed');
  assert.equal(calls.length, 0);

  const later = await job({ nextAttemptAt: new Date(Date.now() + 60000) });
  assert.equal(await w.tick(), 0);
  assert.equal((await EmailJob.findById(later._id)).status, 'pending');

  const stuck = await job({ status: 'sending' });
  await EmailJob.collection.updateOne({ _id: stuck._id }, { $set: { updatedAt: new Date(Date.now() - 10 * 60 * 1000) } });
  const fresh = await job({ status: 'sending' });
  assert.equal(await w.tick(), 1);
  assert.equal((await EmailJob.findById(stuck._id)).status, 'sent');
  assert.equal((await EmailJob.findById(fresh._id)).status, 'sending');
});

test('s ključem ali bez EMAIL_FROM posao ne postaje sent', async () => {
  const { impl, calls } = fakeFetch();
  const j = await job();
  await worker({ fetchImpl: impl, from: '' }).tick();
  assert.equal(calls.length, 0);
  const current = await EmailJob.findById(j._id);
  assert.equal(current.status, 'pending');
  assert.equal(current.attempts, 1);
});
