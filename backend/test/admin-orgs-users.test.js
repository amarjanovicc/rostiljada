const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { User, Organization, Event } = require('../models');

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
  w = await h.world();
});

const actors = () => ({ S: w.superadmin.token, O: w.orgadmin.token, V: w.voditelj.token, X: w.other.token, N: undefined });

/** Provjerava status za svaku ulogu: S superadmin, O orgadmin, V voditelj, X admin druge organizacije, N bez tokena. */
async function matrix(method, path, body, expected) {
  for (const [who, status] of Object.entries(expected)) {
    const res = await h.api(method, typeof path === 'function' ? path() : path, { token: actors()[who], body: typeof body === 'function' ? body() : body });
    assert.equal(res.status, status, `${method} ${typeof path === 'function' ? '(fn)' : path} kao ${who}: ${res.text}`);
    if (status >= 400) assert.ok(res.body.error.code, 'greška ima kod');
  }
}

// ---------- Organizacije ----------

test('organizacije: matrica ovlasti', async () => {
  const a = String(w.org._id);
  await matrix('GET', '/admin/organizations', undefined, { S: 200, O: 403, V: 403, X: 403, N: 401 });
  await matrix('GET', `/admin/organizations/${a}`, undefined, { S: 200, O: 200, V: 403, X: 404, N: 401 });
  await matrix('PATCH', `/admin/organizations/${a}`, { naziv: 'Novi naziv' }, { S: 200, O: 200, V: 403, X: 404, N: 401 });
  await matrix('POST', '/admin/organizations', { naziv: 'Z', slug: 'zzz' }, { O: 403, V: 403, X: 403, N: 401 });
  await matrix('DELETE', `/admin/organizations/${a}`, undefined, { O: 403, V: 403, X: 403, N: 401 });
  assert.equal((await h.api('GET', '/admin/organizations/nije-id', { token: w.superadmin.token })).status, 404);
  assert.equal((await h.api('GET', '/admin/organizations/0123456789abcdef01234567', { token: w.superadmin.token })).status, 404);
});

test('organizacije: kreiranje, zauzet i rezerviran slug, izmjena, brisanje', async () => {
  const token = w.superadmin.token;
  const list = await h.api('GET', '/admin/organizations', { token });
  assert.deepEqual(list.body.items.map((o) => o.slug), ['org-a', 'org-b']);

  const created = await h.api('POST', '/admin/organizations', { token, body: { naziv: ' Nova ', slug: 'Nova-Org' } });
  assert.equal(created.status, 201);
  assert.equal(created.body.naziv, 'Nova');
  assert.equal(created.body.slug, 'nova-org');
  assert.ok(created.body.id && !('_id' in created.body));

  const dup = await h.api('POST', '/admin/organizations', { token, body: { naziv: 'Kopija', slug: 'org-a' } });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.error.code, 'conflict');
  for (const body of [{ naziv: 'X' }, { slug: 'x' }, { naziv: 'X', slug: 'Ne valja!' }, { naziv: 'X', slug: 'admin' }, { naziv: { a: 1 }, slug: 'ok' }]) {
    const res = await h.api('POST', '/admin/organizations', { token, body });
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.error.code, 'validation');
  }

  // Orgadmin mijenja samo naziv; slug koji pošalje se ignorira.
  const byOrgadmin = await h.api('PATCH', `/admin/organizations/${w.org._id}`, { token: w.orgadmin.token, body: { naziv: 'Preimenovana', slug: 'ukraden' } });
  assert.equal(byOrgadmin.status, 200);
  assert.equal(byOrgadmin.body.naziv, 'Preimenovana');
  assert.equal(byOrgadmin.body.slug, 'org-a');

  // Superadmin mijenja slug: javni link se seli odmah.
  await h.api('GET', '/public/org-a');
  const moved = await h.api('PATCH', `/admin/organizations/${w.org._id}`, { token, body: { slug: 'org-nova' } });
  assert.equal(moved.body.slug, 'org-nova');
  assert.equal((await h.api('GET', '/public/org-a')).status, 404);
  assert.equal((await h.api('GET', '/public/org-nova')).status, 200);
  assert.equal((await h.api('PATCH', `/admin/organizations/${w.org._id}`, { token, body: { slug: 'org-b' } })).status, 409);

  // Brisanje: 409 dok ima evente ili korisnike.
  assert.equal((await h.api('DELETE', `/admin/organizations/${w.org._id}`, { token })).status, 409);
  assert.equal((await h.api('DELETE', `/admin/organizations/${created.body.id}`, { token })).status, 204);
  assert.equal(await Organization.countDocuments({ slug: 'nova-org' }), 0);
});

// ---------- Korisnici ----------

test('korisnici: matrica ovlasti', async () => {
  const body = () => ({ username: `novi-${Math.random().toString(36).slice(2)}`, password: 'lozinka-456', role: 'voditelj', organizationId: String(w.org._id) });
  await matrix('GET', '/admin/users', undefined, { S: 200, O: 200, V: 403, X: 200, N: 401 });
  await matrix('POST', '/admin/users', body, { S: 201, O: 201, V: 403, N: 401 });
  await matrix('PATCH', `/admin/users/${w.voditelj.id}`, { aktivan: true }, { S: 200, O: 200, V: 403, X: 404, N: 401 });
  await matrix('DELETE', `/admin/users/${w.voditelj.id}`, undefined, { V: 403, X: 404, N: 401 });
  // Orgadmin ne vidi superadmina.
  await matrix('PATCH', `/admin/users/${w.superadmin.id}`, { aktivan: false }, { O: 404, X: 404, V: 403 });
  await matrix('DELETE', `/admin/users/${w.superadmin.id}`, undefined, { O: 404, X: 404 });
  assert.equal((await User.findById(w.superadmin.id)).aktivan, true);
  assert.equal((await h.api('PATCH', '/admin/users/nije-id', { token: w.superadmin.token, body: {} })).status, 404);
});

test('korisnici: lista je ograničena na organizaciju; resurs nema passwordHash', async () => {
  const mine = await h.api('GET', `/admin/users?organizationId=${w.orgB._id}`, { token: w.orgadmin.token });
  assert.deepEqual(mine.body.items.map((u) => u.username), ['admin-a', 'vod-a']);
  assert.deepEqual(Object.keys(mine.body.items[1]).sort(), ['aktivan', 'createdAt', 'id', 'organization', 'role', 'sports', 'username']);
  assert.deepEqual(mine.body.items[1].organization, { id: String(w.org._id), naziv: 'Org A', slug: 'org-a' });
  assert.deepEqual(mine.body.items[1].sports, [String(w.kosarka._id)]);
  assert.equal(mine.text.includes('passwordHash'), false);

  const all = await h.api('GET', '/admin/users', { token: w.superadmin.token });
  assert.equal(all.body.items.length, 4);
  const filtered = await h.api('GET', `/admin/users?organizationId=${w.orgB._id}`, { token: w.superadmin.token });
  assert.deepEqual(filtered.body.items.map((u) => u.username), ['admin-b']);
  assert.equal((await h.api('GET', '/admin/users?organizationId=x', { token: w.superadmin.token })).status, 400);
});

test('korisnici: kreiranje (pravila po ulozi), validacija, zauzeto ime', async () => {
  const O = w.orgadmin.token;
  const S = w.superadmin.token;
  const ok = await h.api('POST', '/admin/users', {
    token: O, body: { username: ' Novi-Vod ', password: 'lozinka-456', role: 'voditelj', sports: [String(w.tenis._id)], organizationId: String(w.orgB._id) },
  });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.username, 'novi-vod');
  // organizationId koji pošalje orgadmin se ignorira: korisnik ide u njegovu organizaciju.
  assert.equal(ok.body.organization.slug, 'org-a');
  assert.deepEqual(ok.body.sports, [String(w.tenis._id)]);
  assert.equal((await h.api('POST', '/auth/login', { body: { username: 'novi-vod', password: 'lozinka-456' } })).status, 200);

  assert.equal((await h.api('POST', '/admin/users', { token: O, body: { username: 'Novi-vod', password: 'lozinka-456', role: 'orgadmin' } })).status, 409);
  assert.equal((await h.api('POST', '/admin/users', { token: O, body: { username: 'jos-jedan', password: 'lozinka-456', role: 'orgadmin' } })).status, 201);
  // Orgadmin ne može kreirati superadmina.
  assert.equal((await h.api('POST', '/admin/users', { token: O, body: { username: 'zli', password: 'lozinka-456', role: 'superadmin' } })).status, 403);
  // Sport druge organizacije nije dozvoljen.
  const foreign = await h.api('POST', '/admin/users', { token: O, body: { username: 'tudji', password: 'lozinka-456', role: 'voditelj', sports: [String(w.sportB._id)] } });
  assert.equal(foreign.status, 400);
  assert.ok(foreign.body.error.fields.sports);

  for (const body of [
    { username: 'ab', password: 'lozinka-456', role: 'voditelj' },
    { username: 'kratka', password: '1234567', role: 'voditelj' },
    { username: 'bez-uloge', password: 'lozinka-456' },
    { username: 'kriva-uloga', password: 'lozinka-456', role: 'root' },
    { username: 'krivi-sport', password: 'lozinka-456', role: 'voditelj', sports: ['x'] },
  ]) {
    const res = await h.api('POST', '/admin/users', { token: O, body });
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.error.code, 'validation');
  }

  // Superadmin mora navesti organizaciju (osim za superadmina).
  assert.equal((await h.api('POST', '/admin/users', { token: S, body: { username: 'bez-org', password: 'lozinka-456', role: 'orgadmin' } })).status, 400);
  assert.equal((await h.api('POST', '/admin/users', { token: S, body: { username: 'kriva-org', password: 'lozinka-456', role: 'orgadmin', organizationId: '0123456789abcdef01234567' } })).status, 400);
  const sa = await h.api('POST', '/admin/users', { token: S, body: { username: 'drugi-super', password: 'lozinka-456', role: 'superadmin', organizationId: String(w.org._id) } });
  assert.equal(sa.status, 201);
  assert.equal(sa.body.organization, null);
  const forB = await h.api('POST', '/admin/users', { token: S, body: { username: 'vod-b', password: 'lozinka-456', role: 'voditelj', organizationId: String(w.orgB._id), sports: [String(w.sportB._id)] } });
  assert.equal(forB.status, 201);
  assert.equal(forB.body.organization.slug, 'org-b');
});

test('korisnici: izmjena uloge, sportova, statusa i lozinke; zabrane nad samim sobom', async () => {
  const O = w.orgadmin.token;
  const id = w.voditelj.id;
  const sports = await h.api('PATCH', `/admin/users/${id}`, { token: O, body: { sports: [String(w.tenis._id), String(w.odbojka._id)] } });
  assert.equal(sports.status, 200);
  assert.deepEqual(sports.body.sports, [String(w.tenis._id), String(w.odbojka._id)]);
  assert.equal((await h.api('PATCH', `/admin/users/${id}`, { token: O, body: { sports: [String(w.sportB._id)] } })).status, 400);

  const pw = await h.api('PATCH', `/admin/users/${id}`, { token: O, body: { password: 'nova-lozinka-9' } });
  assert.equal(pw.status, 200);
  assert.equal(pw.text.includes('passwordHash'), false);
  assert.equal((await h.api('POST', '/auth/login', { body: { username: 'vod-a', password: 'nova-lozinka-9' } })).status, 200);
  assert.equal((await h.api('PATCH', `/admin/users/${id}`, { token: O, body: { password: 'kratka' } })).status, 400);

  const off = await h.api('PATCH', `/admin/users/${id}`, { token: O, body: { aktivan: false } });
  assert.equal(off.body.aktivan, false);
  assert.equal((await h.api('GET', '/auth/me', { token: w.voditelj.token })).status, 401);

  // Promjena uloge u orgadmina briše dodijeljene sportove.
  const promoted = await h.api('PATCH', `/admin/users/${id}`, { token: O, body: { role: 'orgadmin', aktivan: true } });
  assert.equal(promoted.body.role, 'orgadmin');
  assert.deepEqual(promoted.body.sports, []);
  assert.equal((await h.api('PATCH', `/admin/users/${id}`, { token: O, body: { role: 'superadmin' } })).status, 403);
  assert.equal((await h.api('PATCH', `/admin/users/${id}`, { token: O, body: { role: 'nesto' } })).status, 400);

  // Sam sebi: ni uloga, ni deaktivacija, ni brisanje.
  for (const body of [{ role: 'voditelj' }, { aktivan: false }]) {
    const res = await h.api('PATCH', `/admin/users/${w.orgadmin.id}`, { token: O, body });
    assert.equal(res.status, 403, JSON.stringify(body));
  }
  assert.equal((await h.api('DELETE', `/admin/users/${w.orgadmin.id}`, { token: O })).status, 403);
  assert.equal((await h.api('DELETE', `/admin/users/${w.superadmin.id}`, { token: w.superadmin.token })).status, 403);
  const me = await User.findById(w.orgadmin.id);
  assert.equal(me.role, 'orgadmin');
  assert.equal(me.aktivan, true);

  assert.equal((await h.api('DELETE', `/admin/users/${id}`, { token: O })).status, 204);
  assert.equal(await User.countDocuments({ _id: id }), 0);
  assert.equal(await Event.countDocuments(), 2);

  // Vlastitu lozinku smije promijeniti i ovdje; nakon toga se mora ponovno prijaviti.
  assert.equal((await h.api('PATCH', `/admin/users/${w.orgadmin.id}`, { token: O, body: { password: 'moja-nova-lozinka' } })).status, 200);
  assert.equal((await h.api('GET', '/auth/me', { token: O })).status, 401);
  assert.equal((await h.api('POST', '/auth/login', { body: { username: 'admin-a', password: 'moja-nova-lozinka' } })).status, 200);
});
