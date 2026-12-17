const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const h = require('./helpers');
const config = require('../config');
const rateLimit = require('../lib/rateLimit');
const { randomToken } = require('../utils/normalize');
const { User, Team, Event } = require('../models');
const { createEmailWorker, buildEmail } = require('../services/emailWorker');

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

// ---------- 1. Ubacivanje operatora ----------

test('operatori u tijelu, queryju i parametrima se odbijaju s 400 validation', async () => {
  const O = w.orgadmin.token;
  const team = await h.signup('org-a', w.kosarka);
  const body = [
    ['POST', '/auth/login', { username: { $ne: null }, password: { $ne: null } }],
    ['POST', '/auth/login', { username: ['admin-a'], password: h.PASSWORD }],
    ['POST', '/auth/login', { username: 'admin-a', password: { $gt: '' } }],
    ['POST', '/admin/check-in', { qrToken: { $ne: null } }, O],
    ['POST', '/admin/check-in', { qrToken: [team.qrToken] }, O],
    ['POST', '/public/org-a/teams', { ...h.signupBody(w.kosarka), sportId: { $ne: null } }],
    ['POST', '/public/org-a/teams', { ...h.signupBody(w.kosarka), odgovornaOsoba: { $regex: '.*' } }],
    ['POST', '/public/org-a/teams', { ...h.signupBody(w.kosarka), email: { $ne: 'x' } }],
    ['POST', '/public/org-a/teams', { ...h.signupBody(w.kosarka), clanovi: [{ $ne: 1 }, 'Ana'] }],
    ['POST', '/admin/users', { username: { $ne: 'x' }, password: 'lozinka-456', role: 'voditelj' }, O],
    ['POST', '/admin/users', { username: 'novi-1', password: 'lozinka-456', role: { $ne: 'x' } }, O],
    ['POST', '/admin/users', { username: 'novi-2', password: 'lozinka-456', role: 'voditelj', sports: { $ne: [] } }, O],
    ['POST', '/admin/events', { naziv: 'X', slug: { $ne: null } }, O],
    ['POST', `/admin/events/${w.event._id}/status`, { status: { $ne: 'draft' } }, O],
    ['PUT', `/admin/events/${w.event._id}/days/order`, { ids: [{ $ne: null }] }, O],
    ['PATCH', `/admin/teams/${team.id}`, { nazivTima: { $ne: null } }, O],
  ];
  for (const [method, url, payload, token] of body) {
    const res = await h.api(method, url, { token, body: payload });
    assert.equal(res.status, 400, `${method} ${url} ${JSON.stringify(payload)}: ${res.text}`);
    assert.equal(res.body.error.code, 'validation');
    assert.ok(res.body.error.fields);
  }
  const base = `/admin/events/${w.event._id}/teams`;
  for (const query of ['?status[$ne]=x', '?status[]=confirmed', '?sportId[$ne]=x', '?q[$regex]=.*', '?$where=1', '?checkedIn[$exists]=true', '?status=confirmed&status=waitlist', '?dayId[$in][]=x']) {
    for (const url of [base + query, `${base}/export${query}`]) {
      const res = await h.api('GET', url, { token: O });
      assert.equal(res.status, 400, url);
      assert.equal(res.body.error.code, 'validation');
    }
  }
  assert.equal((await h.api('GET', '/admin/users?organizationId[$ne]=x', { token: w.superadmin.token })).status, 400);
  assert.equal((await h.api('GET', '/admin/events?status[$ne]=draft', { token: O })).status, 400);
  assert.equal((await h.api('GET', '/public/org-a?x[$ne]=1')).status, 400);
  // Parametri putanje su uvijek tekst; neobični znakovi su samo 404.
  for (const url of ['/public/teams/%7B%22%24ne%22%3Anull%7D', '/public/manage/%24ne', '/public/%24where', '/admin/teams/%7B%7D']) {
    assert.equal((await h.api('GET', url, { token: O })).status, 404, url);
  }
  assert.equal(await Team.countDocuments(), 1);
  assert.equal((await Team.findById(team.id)).checkedInAt, null);
});

// ---------- 2. Login ----------

test('login: bcrypt usporedba se izvodi i za nepoznatog i za deaktiviranog korisnika', async () => {
  await User.updateOne({ username: 'vod-a' }, { aktivan: false });
  const original = bcrypt.compare;
  const calls = [];
  bcrypt.compare = (...args) => {
    calls.push(args[1]);
    return original(...args);
  };
  try {
    const texts = [];
    for (const username of ['nepostojeci', 'vod-a', 'admin-a']) {
      const res = await h.api('POST', '/auth/login', { body: { username, password: 'kriva-lozinka' } });
      assert.equal(res.status, 401);
      texts.push(res.text);
    }
    // Ispravna lozinka deaktiviranog računa daje isti odgovor.
    texts.push((await h.api('POST', '/auth/login', { body: { username: 'vod-a', password: h.PASSWORD } })).text);
    assert.equal(calls.length, 4);
    assert.ok(calls.every((hash) => typeof hash === 'string' && hash.startsWith('$2')));
    assert.equal(new Set(texts).size, 1);
  } finally {
    bcrypt.compare = original;
  }
});

test('login: ograničenje vrijedi po korisničkom imenu i po IP adresi; lažni X-Forwarded-For ga ne zaobilazi', async () => {
  config.rateLimit.enabled = true;
  const attempt = (username, ip) => h.api('POST', '/auth/login', { body: { username, password: 'kriva-lozinka' }, headers: ip ? { 'x-forwarded-for': ip } : {} });
  for (let i = 0; i < 5; i += 1) assert.equal((await attempt('admin-a', `10.0.0.${i}`)).status, 401);
  // Bez pouzdanog proxyja zaglavlje X-Forwarded-For se ne uzima u obzir.
  assert.equal((await attempt('admin-a', '10.9.9.9')).status, 429);
  assert.equal((await attempt('Admin-A ', '10.9.9.8')).status, 429);
  // Gađanje različitih imena s iste adrese zaustavlja granica po IP adresi (4 x 5 u minuti).
  let blocked = 0;
  for (let i = 0; i < 20; i += 1) if ((await attempt(`ime-${i}`, `10.1.0.${i}`)).status === 429) blocked += 1;
  assert.ok(blocked >= 5, `blokirano ${blocked}`);
  const res = await attempt('jos-jedno');
  assert.equal(res.status, 429);
  assert.ok(Number(res.headers.get('retry-after')) >= 1);
});

test('prijava tima: lažni X-Forwarded-For ne zaobilazi ograničenje', async () => {
  config.rateLimit.enabled = true;
  let created = 0;
  for (let i = 0; i < 15; i += 1) {
    const res = await h.api('POST', '/public/org-a/teams', { body: h.signupBody(w.odbojka), headers: { 'x-forwarded-for': `203.0.113.${i}` } });
    if (res.status === 201) created += 1;
    else assert.equal(res.status, 429);
  }
  assert.equal(created, 10);
});

// ---------- 3. JWT ----------

test('JWT: prihvaća se samo HS256 s ispravnom tajnom', async () => {
  const payload = { sub: w.superadmin.id, role: 'superadmin', org: null, v: 0 };
  const tokens = [
    jwt.sign(payload, '', { algorithm: 'none' }),
    jwt.sign(payload, process.env.JWT_SECRET, { algorithm: 'HS384' }),
    jwt.sign(payload, process.env.JWT_SECRET, { algorithm: 'HS512' }),
    jwt.sign(payload, 'druga-tajna', { algorithm: 'HS256' }),
    jwt.sign({ ...payload, sub: { $ne: null } }, process.env.JWT_SECRET, { algorithm: 'HS256' }),
    jwt.sign({ role: 'superadmin' }, process.env.JWT_SECRET, { algorithm: 'HS256' }),
  ];
  for (const token of tokens) assert.equal((await h.api('GET', '/admin/organizations', { token })).status, 401);
  const good = jwt.sign(payload, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' });
  assert.equal((await h.api('GET', '/admin/organizations', { token: good })).status, 200);
});

test('pokretanje: u produkciji server odbija kratak ili nepostojeći JWT_SECRET, inače samo upozorava', () => {
  const run = (env) =>
    spawnSync(process.execPath, ['index.js'], {
      cwd: path.join(__dirname, '..'),
      // Nedostupna lokalna adresa: proces nikad ne dolazi do prave baze (i ne čita MONGO_URI iz .env).
      env: { PATH: process.env.PATH, MONGO_URI: 'mongodb://127.0.0.1:1/nema?serverSelectionTimeoutMS=300', PORT: '0', RESEND_API_KEY: '', ...env },
      encoding: 'utf8',
      timeout: 20000,
    });
  const short = run({ NODE_ENV: 'production', JWT_SECRET: 'prekratka-tajna' });
  assert.equal(short.status, 1);
  assert.match(short.stderr, /JWT_SECRET je prekratak/);
  assert.equal(short.stderr.includes('prekratka-tajna'), false);
  assert.equal(/MongoDB/.test(short.stderr + short.stdout), false, 'izlazi prije spajanja na bazu');

  const missing = run({ NODE_ENV: 'production', JWT_SECRET: '' });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /JWT_SECRET nije postavljen/);

  const dev = run({ NODE_ENV: 'development', JWT_SECRET: 'prekratka-tajna' });
  assert.match(dev.stderr, /UPOZORENJE: JWT_SECRET je kraći od 32 znaka/);
  // Prošao je provjeru tajne i stao tek na (namjerno nedostupnoj) bazi.
  assert.match(dev.stderr, /Greška prilikom povezivanja na MongoDB/);

  const ok = run({ NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(32) });
  assert.equal(/JWT_SECRET/.test(ok.stderr), false);
  assert.match(ok.stderr, /Greška prilikom povezivanja na MongoDB/);
});

// ---------- 4. Tokeni ----------

test('tokeni: najmanje 128 bita iz crypto.randomBytes; manageToken se ne pojavljuje ni u jednom admin ili javnom odgovoru', async () => {
  const created = await h.signup('org-a', w.kosarka, { email: 'a@x.hr' });
  const stored = await Team.findById(created.id);
  assert.ok(Buffer.from(stored.qrToken, 'base64url').length >= 16);
  assert.ok(Buffer.from(stored.manageToken, 'base64url').length >= 16);
  assert.equal(new Set(Array.from({ length: 2000 }, () => randomToken(16))).size, 2000);

  const O = w.orgadmin.token;
  const e = String(w.event._id);
  const responses = [
    await h.api('GET', `/admin/events/${e}/teams?status=all`, { token: O }),
    await h.api('GET', `/admin/events/${e}/teams/export?status=all`, { token: O }),
    await h.api('GET', `/admin/teams/${created.id}`, { token: O }),
    await h.api('PATCH', `/admin/teams/${created.id}`, { token: O, body: { clanovi: ['A', 'B'] } }),
    await h.api('POST', '/admin/check-in', { token: O, body: { qrToken: created.qrToken } }),
    await h.api('POST', `/admin/teams/${created.id}/check-in`, { token: O }),
    await h.api('DELETE', `/admin/teams/${created.id}/check-in`, { token: O }),
    await h.api('GET', `/admin/events/${e}`, { token: O }),
    await h.api('GET', `/public/teams/${created.qrToken}`),
    await h.api('GET', '/public/org-a'),
    await h.api('POST', `/admin/teams/${created.id}/cancel`, { token: O }),
  ];
  for (const res of responses) {
    assert.equal(res.status, 200);
    assert.equal(res.text.includes(created.manageToken), false);
    assert.equal(res.text.includes('manageToken'), false);
  }
});

// ---------- 5. Vrijednosti koje frontend prikazuje ----------

test('linkovi, email i boje se provjeravaju pri upisu', async () => {
  const O = w.orgadmin.token;
  const patch = (body) => h.api('PATCH', `/admin/events/${w.event._id}`, { token: O, body });
  const badUrls = ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,<script>alert(1)</script>', '//zlo.example/x.png', 'http://primjer.hr/x.png', '/logo.png', 'https://', 'https://a.hr/"onerror="x', 'https://a.hr/ x', 'vbscript:x', ' javascript:alert(1)', 'https://korisnik:lozinka@a.hr/'];
  for (const url of badUrls) {
    for (const [body, field] of [
      [{ logoUrl: url }, 'logoUrl'],
      [{ sponsorLogos: [{ url, alt: 'x' }] }, 'sponsorLogos.0.url'],
      [{ social: { instagram: url } }, 'social.instagram'],
      [{ social: { web: url } }, 'social.web'],
    ]) {
      const res = await patch(body);
      assert.equal(res.status, 400, `${field} ${url}`);
      assert.ok(res.body.error.fields[field], `${field} ${url}: ${res.text}`);
    }
  }
  for (const email of ['nije-email', 'a@b', 'a@b.hr<script>', '"a"@b.hr', 'a b@c.hr', 'a@b.hr\r\nBcc: x@y.hr']) {
    const res = await patch({ contactEmail: email });
    assert.equal(res.status, 400, email);
    assert.ok(res.body.error.fields.contactEmail);
  }
  const badColors = ['url(https://zlo.example/x)', 'red;}body{display:none', '#fff;', '#fff}', 'var(--x)', 'expression(alert(1))', 'red', '#12345', 'rgb(1,2,3);', 'rgb(1,2,3)}', 'rgba(1,2,3,url(x))', '</style>', { $ne: 1 }, 5];
  for (const color of badColors) {
    for (const [method, url, body] of [
      ['PATCH', `/admin/events/${w.event._id}`, { theme: { bg: color } }],
      ['PATCH', `/admin/days/${w.dan1._id}`, { theme: { buttonBg: color } }],
      ['POST', `/admin/events/${w.event._id}/days`, { naziv: 'Novi dan', theme: { labelColor: color } }],
    ]) {
      const res = await h.api(method, url, { token: O, body });
      assert.equal(res.status, 400, `${url} ${JSON.stringify(color)}`);
      assert.ok(Object.keys(res.body.error.fields)[0].startsWith('theme.'));
    }
  }
  // Ništa od toga nije upisano.
  const event = await Event.findById(w.event._id).lean();
  assert.equal(event.logoUrl, undefined);
  assert.deepEqual(event.sponsorLogos, []);
  assert.equal(event.contactEmail, undefined);

  const good = await patch({
    logoUrl: 'https://primjer.hr/logo.png', sponsorLogos: [{ url: 'https://primjer.hr/s.png', alt: '<b>Sponzor</b>' }], social: { web: 'https://primjer.hr/?a=1&b=2' },
    contactEmail: 'Kontakt@Primjer.hr', theme: { bg: '#FFF', cardBg: '#11223344', labelColor: 'rgb(1, 2, 3)', buttonBg: 'rgba(1,2,3,0.5)', buttonText: 'hsl(120, 50%, 50%)', buttonBorder: 'hsla(120deg 50% 50% / 0.5)' },
  });
  assert.equal(good.status, 200, good.text);
  assert.equal(good.body.theme.buttonBg, 'rgba(1,2,3,0.5)');
  assert.equal(good.body.contactEmail, 'kontakt@primjer.hr');
  // Prijava tima: email mora biti običan email.
  const signup = await h.api('POST', '/public/org-a/teams', { body: h.signupBody(w.kosarka, { email: 'a@b.hr\r\nBcc: zrtva@x.hr' }) });
  assert.equal(signup.status, 400);
  assert.ok(signup.body.error.fields.email);
});

// ---------- 6. HTTP ----------

test('HTTP: sigurnosna zaglavlja, bez X-Powered-By, CORS samo za dozvoljene origine i bez zvjezdice', async () => {
  for (const url of ['/health', '/public/org-a', '/nema-me']) {
    const res = await h.api('GET', url, { headers: { origin: 'https://zlo.example' } });
    assert.notEqual(res.status, 500);
    assert.equal(res.headers.get('x-powered-by'), null);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.match(res.headers.get('content-security-policy'), /default-src 'none'/);
    assert.match(res.headers.get('strict-transport-security'), /max-age=\d+/);
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  }
  const allowed = await h.api('GET', '/public/org-a', { headers: { origin: 'http://localhost:5173' } });
  assert.equal(allowed.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  assert.match(allowed.headers.get('access-control-expose-headers'), /Retry-After/);
  assert.equal(allowed.headers.get('cache-control'), 'no-store');

  const preflight = await fetch(`${h.baseUrl()}/api/public/org-a/teams`, {
    method: 'OPTIONS', headers: { origin: 'https://zlo.example', 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' },
  });
  assert.ok(preflight.status < 500);
  assert.equal(preflight.headers.get('access-control-allow-origin'), null);

  // Tijelo veće od 50 kB se odbija prije obrade.
  const big = await h.api('POST', '/auth/login', { body: { username: 'admin-a', password: 'x'.repeat(51 * 1024) } });
  assert.equal(big.status, 400);
  assert.equal(big.body.error.code, 'bad_request');
  const fits = await h.api('POST', '/auth/login', { body: { username: 'admin-a', password: 'x'.repeat(100), pad: 'y'.repeat(40 * 1024) } });
  assert.equal(fits.status, 401);
});

// ---------- 7. Ovlasti ----------

test('CORS: Retry-After je izložen i na 429 odgovoru za dozvoljeni origin', async () => {
  config.rateLimit.enabled = true;
  const origin = 'http://localhost:5173';
  let blocked;
  for (let i = 0; i < 6; i += 1) {
    blocked = await h.api('POST', '/auth/login', { headers: { origin }, body: { username: 'admin-a', password: 'kriva-lozinka' } });
  }
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
  assert.equal(blocked.headers.get('access-control-allow-origin'), origin);
  const exposed = blocked.headers.get('access-control-expose-headers').split(',').map((x) => x.trim().toLowerCase());
  assert.ok(exposed.includes('retry-after'));
  // Preflight za prijavu tima također ne smije otkriti ništa što nije dozvoljeno.
  const preflight = await fetch(`${h.baseUrl()}/api/public/org-a/teams`, {
    method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' },
  });
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
});

test('orgadmin ne može do superadmina, tuđe organizacije ni tuđih sportova; role/organization/passwordHash se ne mogu podmetnuti', async () => {
  const O = w.orgadmin.token;
  const before = await User.findById(w.orgadmin.id).select('+passwordHash').lean();

  assert.equal((await h.api('POST', '/admin/users', { token: O, body: { username: 'zli-super', password: 'lozinka-456', role: 'superadmin' } })).status, 403);
  assert.equal((await h.api('PATCH', `/admin/users/${w.voditelj.id}`, { token: O, body: { role: 'superadmin' } })).status, 403);
  assert.equal((await h.api('PATCH', `/admin/users/${w.orgadmin.id}`, { token: O, body: { role: 'superadmin' } })).status, 403);
  for (const [method, body] of [['PATCH', { password: 'preuzet-racun-1' }], ['PATCH', { aktivan: false }], ['PATCH', { role: 'voditelj' }], ['DELETE', undefined]]) {
    assert.equal((await h.api(method, `/admin/users/${w.superadmin.id}`, { token: O, body })).status, 404);
    assert.equal((await h.api(method, `/admin/users/${w.other.id}`, { token: O, body })).status, 404);
  }
  assert.equal((await h.api('POST', '/auth/login', { body: { username: 'super', password: h.PASSWORD } })).status, 200);
  assert.equal((await h.api('POST', '/auth/login', { body: { username: 'admin-b', password: h.PASSWORD } })).status, 200);

  // Premještanje u drugu organizaciju i podmetanje polja: ignorira se.
  const hash = await bcrypt.hash('podmetnuta-lozinka', 4);
  const moved = await h.api('PATCH', `/admin/users/${w.voditelj.id}`, {
    token: O, body: { organization: String(w.orgB._id), organizationId: String(w.orgB._id), passwordHash: hash, username: 'preimenovan', tokenVersion: 99, _id: w.other.id },
  });
  assert.equal(moved.status, 200);
  assert.equal(moved.body.organization.slug, 'org-a');
  assert.equal(moved.body.username, 'vod-a');
  const created = await h.api('POST', '/admin/users', {
    token: O, body: { username: 'novi-korisnik', password: 'lozinka-456', role: 'voditelj', organization: String(w.orgB._id), organizationId: String(w.orgB._id), passwordHash: hash, aktivan: false },
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.organization.slug, 'org-a');
  assert.equal((await h.api('POST', '/auth/login', { body: { username: 'novi-korisnik', password: 'podmetnuta-lozinka' } })).status, 401);
  assert.equal((await h.api('POST', '/auth/login', { body: { username: 'vod-a', password: 'podmetnuta-lozinka' } })).status, 401);
  assert.equal((await h.api('POST', '/auth/login', { body: { username: 'vod-a', password: h.PASSWORD } })).status, 200);

  // Sportovi druge organizacije.
  for (const sports of [[String(w.sportB._id)], [String(w.kosarka._id), String(w.sportB._id)], ['0123456789abcdef01234567']]) {
    assert.equal((await h.api('PATCH', `/admin/users/${w.voditelj.id}`, { token: O, body: { sports } })).status, 400);
    assert.equal((await h.api('POST', '/admin/users', { token: O, body: { username: 'tudji-sport', password: 'lozinka-456', role: 'voditelj', sports } })).status, 400);
  }
  assert.deepEqual((await User.findById(w.voditelj.id)).sports.map(String), [String(w.kosarka._id)]);

  // Promjena vlastite lozinke ne prima role ni organization.
  await h.api('POST', '/auth/password', { token: O, body: { currentPassword: h.PASSWORD, newPassword: 'nova-lozinka-77', role: 'superadmin', organization: null } });
  const after = await User.findById(w.orgadmin.id).select('+passwordHash').lean();
  assert.equal(after.role, 'orgadmin');
  assert.equal(String(after.organization), String(before.organization));
  assert.notEqual(after.passwordHash, before.passwordHash);
  assert.equal(await User.countDocuments({ role: 'superadmin' }), 1);
});

test('deaktivacija i promjena lozinke vrijede već na sljedećem zahtjevu', async () => {
  const O = w.orgadmin.token;
  const V = w.voditelj.token;
  assert.equal((await h.api('GET', '/auth/me', { token: V })).status, 200);

  // Admin promijeni lozinku: stari token korisnika odmah prestaje vrijediti, stara lozinka također.
  await h.api('PATCH', `/admin/users/${w.voditelj.id}`, { token: O, body: { password: 'nova-lozinka-55' } });
  assert.equal((await h.api('GET', '/auth/me', { token: V })).status, 401);
  assert.equal((await h.api('GET', `/admin/events/${w.event._id}/teams`, { token: V })).status, 401);
  assert.equal((await h.api('POST', '/auth/login', { body: { username: 'vod-a', password: h.PASSWORD } })).status, 401);
  const relogin = await h.api('POST', '/auth/login', { body: { username: 'vod-a', password: 'nova-lozinka-55' } });
  assert.equal(relogin.status, 200);
  assert.equal((await h.api('GET', '/auth/me', { token: relogin.body.token })).status, 200);

  // Deaktivacija: novi token odmah prestaje vrijediti; ponovna aktivacija ga vraća.
  await h.api('PATCH', `/admin/users/${w.voditelj.id}`, { token: O, body: { aktivan: false } });
  assert.equal((await h.api('GET', '/auth/me', { token: relogin.body.token })).status, 401);
  assert.equal((await h.api('POST', '/admin/check-in', { token: relogin.body.token, body: { qrToken: 'x' } })).status, 401);

  // Korisnik sam promijeni lozinku: token kojim je to napravio (npr. ukraden) više ne vrijedi.
  const own = await h.api('POST', '/auth/password', { token: O, body: { currentPassword: h.PASSWORD, newPassword: 'moja-nova-lozinka' } });
  assert.equal(own.status, 204);
  assert.equal((await h.api('GET', '/auth/me', { token: O })).status, 401);
  assert.equal((await h.api('POST', '/auth/login', { body: { username: 'admin-a', password: 'moja-nova-lozinka' } })).status, 200);
});

// ---------- 8. Email i logovi ----------

test('email: korisnički unos ne može ubaciti zaglavlja ni HTML; log u produkciji nema tajni token', async () => {
  const team = await Team.create({
    event: w.event._id, day: w.dan1._id, sport: w.kosarka._id, email: 'tim@primjer.hr', odgovornaOsoba: '091',
    nazivTima: 'Tim\r\nBcc: zrtva@x.hr <img src=x onerror=alert(1)>', clanovi: ['<script>alert(1)</script>', 'Ana'],
  });
  const ctx = { team, sport: { naziv: 'Košarka "<b>"', vrijeme: '', lokacija: '' }, day: { naziv: 'Dan <1>', datum: null }, event: { naziv: 'Turnir\n<i>A</i>' }, org: { slug: 'org-a' } };
  const email = buildEmail({ type: 'confirmed', to: 'tim@primjer.hr' }, ctx, 'https://prijave.primjer.hr');
  assert.equal(/[\r\n]/.test(email.subject), false);
  assert.ok(email.subject.length <= 200);
  for (const raw of ['<img', '<script', '<b>', '<i>', '<1>']) assert.equal(email.html.includes(raw), false, raw);
  assert.ok(email.html.includes('&lt;img src=x onerror=alert(1)&gt;'));

  const { EmailJob } = require('../models');
  await EmailJob.create({ team: team._id, event: w.event._id, type: 'confirmed', to: 'tim@primjer.hr' });
  await EmailJob.create({ team: team._id, event: w.event._id, type: 'confirmed', to: 'tim@primjer.hr' });
  const prod = [];
  await createEmailWorker({ apiKey: '', redactTokens: true, log: (line) => prod.push(line), sleep: async () => {}, publicUrl: 'https://p.hr' }).processOne();
  assert.equal(prod.join('\n').includes(team.manageToken), false);
  assert.ok(prod.join('\n').includes('<manageToken>'));
  const dev = [];
  await createEmailWorker({ apiKey: '', redactTokens: false, log: (line) => dev.push(line), sleep: async () => {}, publicUrl: 'https://p.hr' }).processOne();
  assert.ok(dev.join('\n').includes(team.manageToken));
});

test('logovi: neuspjela prijava i interna greška ne zapisuju lozinku, token ni tijelo zahtjeva', async () => {
  const lines = [];
  const original = { log: console.log, error: console.error, warn: console.warn };
  const capture = (...args) => lines.push(args.map((a) => (a instanceof Error ? `${a.stack}` : typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
  console.log = capture;
  console.error = capture;
  console.warn = capture;
  const findOne = Team.findOne;
  try {
    await h.api('POST', '/auth/login', { body: { username: 'admin-a', password: 'TAJNA-LOZINKA-U-LOGU' } });
    await h.api('POST', '/auth/login', { body: { username: 'admin-a', password: h.PASSWORD } });
    await h.api('GET', '/auth/me', { token: w.orgadmin.token });
    Team.findOne = () => {
      throw new Error('baza je pala');
    };
    const res = await h.api('GET', '/public/manage/TAJNI-MANAGE-TOKEN-1234567890');
    assert.equal(res.status, 500);
    const scan = await h.api('POST', '/admin/check-in', { token: w.orgadmin.token, body: { qrToken: 'TAJNI-QR-TOKEN-123456' } });
    assert.equal(scan.status, 500);
  } finally {
    Team.findOne = findOne;
    Object.assign(console, original);
  }
  const all = lines.join('\n');
  assert.ok(all.includes('baza je pala'), 'interna greška je zapisana na serveru');
  for (const secret of ['TAJNA-LOZINKA-U-LOGU', h.PASSWORD, w.orgadmin.token, 'TAJNI-MANAGE-TOKEN', 'TAJNI-QR-TOKEN', 'Bearer ', 'passwordHash']) {
    assert.equal(all.includes(secret), false, secret);
  }
});

// ---------- 9. Ograničenje zahtjeva ----------

test('ograničenje zahtjeva: memorija je omeđena i stari ključevi istječu', () => {
  const saved = config.rateLimit.maxKeys;
  config.rateLimit.maxKeys = 1000;
  try {
    rateLimit.reset();
    const now = Date.now();
    for (let i = 0; i < 50000; i += 1) rateLimit.hit(`signup:10.${i >> 16}.${(i >> 8) & 255}.${i & 255}`, 10, 60000, now);
    assert.ok(rateLimit.size() <= 1000, `ključeva: ${rateLimit.size()}`);
    // Ograničenje i dalje radi za aktivan ključ.
    for (let i = 0; i < 10; i += 1) assert.equal(rateLimit.hit('signup:1.2.3.4', 10, 60000, now), 0);
    assert.ok(rateLimit.hit('signup:1.2.3.4', 10, 60000, now) > 0);
    // Nakon isteka prozora ključevi se brišu i brojanje kreće ispočetka.
    rateLimit.sweep(now + 61000);
    assert.equal(rateLimit.size(), 0);
    assert.equal(rateLimit.hit('signup:1.2.3.4', 10, 60000, now + 61000), 0);
  } finally {
    config.rateLimit.maxKeys = saved;
    rateLimit.reset();
  }
});
