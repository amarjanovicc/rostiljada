const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const h = require('./helpers');
const config = require('../config');
const { User } = require('../models');

let w;
before(async () => {
  await h.startDb();
  await h.startApp();
});
after(async () => {
  await h.stopApp();
  await h.stopDb();
});
beforeEach(async () => {
  await h.resetAll();
  config.rateLimit.enabled = false;
  w = await h.world();
});

test('login: token, korisnik s organizacijom i sportovima; passwordHash se ne vraća', async () => {
  const res = await h.api('POST', '/auth/login', { body: { username: ' VOD-A ', password: h.PASSWORD } });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.user, {
    id: w.voditelj.id, username: 'vod-a', role: 'voditelj',
    organization: { id: String(w.org._id), naziv: 'Org A', slug: 'org-a' },
    sports: [String(w.kosarka._id)],
  });
  assert.equal(res.text.includes('passwordHash'), false);
  const payload = jwt.verify(res.body.token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
  assert.equal(payload.sub, w.voditelj.id);
  assert.equal(payload.role, 'voditelj');
  assert.equal(payload.org, String(w.org._id));
  assert.equal(payload.exp - payload.iat, 8 * 3600);

  const sa = await h.api('POST', '/auth/login', { body: { username: 'super', password: h.PASSWORD } });
  assert.equal(sa.body.user.organization, null);
  assert.equal(jwt.decode(sa.body.token).org, null);
});

test('login: ista greška za nepostojećeg korisnika, krivu lozinku i deaktiviran račun', async () => {
  await User.updateOne({ username: 'admin-b' }, { aktivan: false });
  const cases = [
    { username: 'nema-me', password: h.PASSWORD },
    { username: 'admin-a', password: 'kriva-lozinka' },
    { username: 'admin-b', password: h.PASSWORD },
  ];
  const bodies = [];
  for (const body of cases) {
    const res = await h.api('POST', '/auth/login', { body });
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, 'invalid_credentials');
    bodies.push(res.text);
  }
  assert.equal(new Set(bodies).size, 1);
});

test('login: validacija i pokušaj NoSQL injekcije', async () => {
  for (const body of [{}, { username: 'admin-a' }, { username: { $ne: null }, password: { $ne: null } }, { username: 'admin-a', password: 5 }]) {
    const res = await h.api('POST', '/auth/login', { body });
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.error.code, 'validation');
    assert.ok(res.body.error.fields);
  }
});

test('login: ograničenje 5/min po IP adresi i korisničkom imenu, s Retry-After', async () => {
  config.rateLimit.enabled = true;
  for (let i = 0; i < 5; i += 1) {
    const res = await h.api('POST', '/auth/login', { body: { username: 'admin-a', password: 'kriva-lozinka' } });
    assert.equal(res.status, 401);
  }
  const blocked = await h.api('POST', '/auth/login', { body: { username: 'admin-a', password: h.PASSWORD } });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error.code, 'rate_limited');
  assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
  // Drugo korisničko ime s iste adrese još smije.
  const otherUser = await h.api('POST', '/auth/login', { body: { username: 'vod-a', password: h.PASSWORD } });
  assert.equal(otherUser.status, 200);
});

test('me: vraća korisnika; bez tokena, s krivim, isteklim ili tuđe potpisanim tokenom 401', async () => {
  const ok = await h.api('GET', '/auth/me', { token: w.orgadmin.token });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.user.username, 'admin-a');

  const expired = jwt.sign({ sub: w.orgadmin.id, role: 'orgadmin', org: null }, process.env.JWT_SECRET, { expiresIn: -10 });
  const forged = jwt.sign({ sub: w.orgadmin.id, role: 'superadmin', org: null }, 'kriva-tajna');
  const none = jwt.sign({ sub: w.orgadmin.id }, '', { algorithm: 'none' });
  for (const token of [undefined, 'smece', expired, forged, none]) {
    const res = await h.api('GET', '/auth/me', { token });
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, 'unauthenticated');
  }
});

test('deaktiviran ili obrisan korisnik odmah gubi pristup, iako token još vrijedi', async () => {
  await User.updateOne({ _id: w.voditelj.user._id }, { aktivan: false });
  assert.equal((await h.api('GET', '/auth/me', { token: w.voditelj.token })).status, 401);
  await User.deleteOne({ _id: w.orgadmin.user._id });
  assert.equal((await h.api('GET', '/admin/events', { token: w.orgadmin.token })).status, 401);
});

test('uloga se čita iz baze, ne iz tokena', async () => {
  // Token tvrdi da je korisnik superadmin, ali u bazi je voditelj.
  const token = jwt.sign({ sub: w.voditelj.id, role: 'superadmin', org: null }, process.env.JWT_SECRET, { expiresIn: '1h' });
  assert.equal((await h.api('GET', '/admin/organizations', { token })).status, 403);
});

test('promjena lozinke: validacija, kriva trenutna, uspjeh', async () => {
  const token = w.orgadmin.token;
  const short = await h.api('POST', '/auth/password', { token, body: { currentPassword: h.PASSWORD, newPassword: 'kratka' } });
  assert.equal(short.status, 400);
  assert.ok(short.body.error.fields.newPassword);

  const wrong = await h.api('POST', '/auth/password', { token, body: { currentPassword: 'nije-ta', newPassword: 'nova-lozinka-1' } });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.body.error.code, 'invalid_credentials');

  const ok = await h.api('POST', '/auth/password', { token, body: { currentPassword: h.PASSWORD, newPassword: 'nova-lozinka-1' } });
  assert.equal(ok.status, 204);
  assert.equal((await h.api('POST', '/auth/login', { body: { username: 'admin-a', password: h.PASSWORD } })).status, 401);
  assert.equal((await h.api('POST', '/auth/login', { body: { username: 'admin-a', password: 'nova-lozinka-1' } })).status, 200);
  assert.equal((await h.api('POST', '/auth/password', { body: { currentPassword: 'a', newPassword: 'nova-lozinka-2' } })).status, 401);
});
