const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { Sport, Team, EmailJob } = require('../models');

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
async function matrix(method, path, body, expected) {
  for (const [who, status] of Object.entries(expected)) {
    const res = await h.api(method, path, { token: actors()[who], body });
    assert.equal(res.status, status, `${method} ${path} kao ${who}: ${res.text}`);
    if (status >= 400) assert.ok(res.body.error.code);
  }
}
const count = async (sport) => (await Sport.findById(sport._id)).confirmedCount;
const list = (token, query = '') => h.api('GET', `/admin/events/${w.event._id}/teams${query}`, { token });

test('prijave: matrica ovlasti; voditelj ne doseže tim izvan svojih sportova ni jednom rutom', async () => {
  const mine = await h.signup('org-a', w.kosarka); // voditeljev sport
  const foreign = await h.signup('org-a', w.tenis); // sport koji voditelju nije dodijeljen
  const e = String(w.event._id);

  await matrix('GET', `/admin/events/${e}/teams`, undefined, { S: 200, O: 200, V: 200, X: 404, N: 401 });
  await matrix('GET', `/admin/events/${e}/teams/export`, undefined, { S: 200, O: 200, V: 200, X: 404, N: 401 });
  await matrix('GET', `/admin/teams/${mine.id}`, undefined, { S: 200, O: 200, V: 200, X: 404, N: 401 });
  await matrix('PATCH', `/admin/teams/${mine.id}`, { clanovi: ['A', 'B'] }, { S: 200, O: 200, V: 200, X: 404, N: 401 });
  await matrix('POST', `/admin/teams/${mine.id}/check-in`, undefined, { S: 200, O: 200, V: 200, X: 404, N: 401 });
  await matrix('POST', '/admin/check-in', { qrToken: mine.qrToken }, { S: 200, O: 200, V: 200, X: 404, N: 401 });
  await matrix('DELETE', `/admin/teams/${mine.id}/check-in`, undefined, { S: 200, O: 200, V: 200, X: 404, N: 401 });
  await matrix('DELETE', `/admin/teams/${mine.id}`, undefined, { V: 403, X: 404, N: 401 });
  await matrix('POST', `/admin/teams/${mine.id}/cancel`, undefined, { X: 404, N: 401, V: 200 });

  // Tim sporta koji voditelju nije dodijeljen: 404 na svakoj ruti i ništa se ne mijenja.
  const V = w.voditelj.token;
  const routes = [
    ['GET', `/admin/teams/${foreign.id}`],
    ['PATCH', `/admin/teams/${foreign.id}`, { nazivTima: 'Hakiran' }],
    ['POST', `/admin/teams/${foreign.id}/cancel`],
    ['POST', `/admin/teams/${foreign.id}/check-in`],
    ['DELETE', `/admin/teams/${foreign.id}/check-in`],
    ['POST', '/admin/check-in', { qrToken: foreign.qrToken }],
    ['GET', `/admin/events/${e}/teams?sportId=${w.tenis._id}`],
    ['GET', `/admin/events/${e}/teams/export?sportId=${w.tenis._id}`],
  ];
  for (const [method, path, body] of routes) {
    const res = await h.api(method, path, { token: V, body });
    assert.equal(res.status, 404, `${method} ${path}: ${res.text}`);
    assert.equal(res.body.error.code, 'not_found');
  }
  assert.equal((await h.api('DELETE', `/admin/teams/${foreign.id}`, { token: V })).status, 403);
  const untouched = await Team.findById(foreign.id);
  assert.equal(untouched.nazivTima, foreign.nazivTima);
  assert.equal(untouched.status, 'confirmed');
  assert.equal(untouched.checkedInAt, null);

  // Lista i export voditelju vraćaju samo njegove sportove, uz bilo koje filtre.
  for (const query of ['', '?status=all', `?dayId=${w.dan1._id}`, `?q=${encodeURIComponent(foreign.nazivTima)}`, '?checkedIn=false', '?limit=500']) {
    const res = await list(V, query);
    assert.equal(res.status, 200);
    assert.ok(res.body.items.every((t) => t.sport.id === String(w.kosarka._id)), query);
    assert.equal(res.text.includes(foreign.nazivTima), false, query);
    const csv = await h.api('GET', `/admin/events/${e}/teams/export${query}`, { token: V });
    assert.equal(csv.text.includes(foreign.nazivTima), false, query);
  }

  // Tim druge organizacije: 404 za sve uloge organizacije A, i po ID-u i po QR tokenu.
  const theirs = await h.signup('org-b', w.sportB);
  for (const token of [w.orgadmin.token, V]) {
    assert.equal((await h.api('GET', `/admin/teams/${theirs.id}`, { token })).status, 404);
    assert.equal((await h.api('POST', '/admin/check-in', { token, body: { qrToken: theirs.qrToken } })).status, 404);
    assert.equal((await h.api('POST', `/admin/teams/${theirs.id}/cancel`, { token })).status, 404);
    assert.equal((await h.api('GET', `/admin/events/${w.eventB._id}/teams`, { token })).status, 404);
  }
  assert.equal((await h.api('DELETE', `/admin/teams/${theirs.id}`, { token: w.orgadmin.token })).status, 404);
  assert.equal((await Team.findById(theirs.id)).status, 'confirmed');
  // Neispravan ID je 404.
  assert.equal((await h.api('GET', '/admin/teams/x', { token: w.superadmin.token })).status, 404);
  assert.equal((await h.api('GET', '/admin/events/x/teams', { token: w.superadmin.token })).status, 404);
});

test('prijave: resurs nema tajne podatke; lista ima redoslijed, stranice i ukupan broj', async () => {
  const k = [];
  for (let i = 0; i < 4; i += 1) k.push(await h.signup('org-a', w.kosarka));
  const o = await h.signup('org-a', w.odbojka);
  const t = await h.signup('org-a', w.tenis);
  const cancelled = await h.signup('org-a', w.tenis);
  await h.api('POST', `/public/manage/${cancelled.manageToken}/cancel`);

  const res = await list(w.orgadmin.token);
  assert.equal(res.status, 200);
  assert.equal(res.body.total, 6);
  assert.equal(res.body.page, 1);
  assert.equal(res.body.limit, 100);
  // Sport po redoslijedu (dan pa sport), potvrđeni prije liste čekanja, pa vrijeme prijave.
  assert.deepEqual(res.body.items.map((x) => x.id), [k[0].id, k[1].id, k[2].id, k[3].id, t.id, o.id]);
  assert.deepEqual(res.body.items.map((x) => x.waitlistPosition), [null, null, 1, 2, null, null]);
  const item = res.body.items[0];
  assert.deepEqual(item.sport, { id: String(w.kosarka._id), naziv: 'Košarka' });
  assert.deepEqual(item.day, { id: String(w.dan1._id), naziv: 'Dan 1' });
  assert.equal(item.qrToken, k[0].qrToken);
  for (const secret of ['manageToken', 'nazivKey', 'kontaktKey', k[0].manageToken, '_id']) assert.equal(res.text.includes(secret), false, secret);

  const page2 = await list(w.orgadmin.token, '?limit=4&page=2');
  assert.deepEqual(page2.body.items.map((x) => x.id), [t.id, o.id]);
  assert.equal(page2.body.total, 6);
  assert.equal((await list(w.orgadmin.token, '?limit=9999')).body.limit, 500);
  for (const bad of ['?page=0', '?limit=abc', '?status=nesto', '?checkedIn=mozda', '?sportId=x', '?dayId=x', '?q=a&q=b', `?q=${'x'.repeat(101)}`]) {
    const r = await list(w.orgadmin.token, bad);
    assert.equal(r.status, 400, bad);
    assert.equal(r.body.error.code, 'validation');
  }

  const one = await h.api('GET', `/admin/teams/${k[3].id}`, { token: w.orgadmin.token });
  assert.equal(one.body.waitlistPosition, 2);
  assert.equal(one.body.status, 'waitlist');
  assert.equal('manageToken' in one.body, false);
});

test('prijave: filtri po danu, sportu, statusu, dolasku i pretraga bez regexa iz unosa', async () => {
  const O = w.orgadmin.token;
  const a = await h.signup('org-a', w.kosarka, { nazivTima: 'Plavi (A+B)', odgovornaOsoba: '091 222 3333', clanovi: ['Šime Šimić', 'Ana'] });
  await h.signup('org-a', w.kosarka, { nazivTima: 'Čvrsti' });
  const c = await h.signup('org-a', w.kosarka, { nazivTima: 'Zeleni.*' });
  const d = await h.signup('org-a', w.odbojka, { nazivTima: 'Žuti' });
  await h.api('POST', `/public/manage/${d.manageToken}/cancel`);
  await Team.updateOne({ _id: a.id }, { checkedInAt: new Date() });
  const names = async (query) => (await list(O, query)).body.items.map((x) => x.nazivTima).sort();

  assert.deepEqual(await names(`?sportId=${w.kosarka._id}`), ['Plavi (A+B)', 'Zeleni.*', 'Čvrsti']);
  assert.deepEqual(await names(`?dayId=${w.dan2._id}`), []);
  assert.deepEqual(await names(`?dayId=${w.dan2._id}&status=cancelled`), ['Žuti']);
  assert.deepEqual(await names('?status=waitlist'), ['Zeleni.*']);
  assert.deepEqual(await names('?status=confirmed,cancelled'), ['Plavi (A+B)', 'Čvrsti', 'Žuti']);
  assert.equal((await names('?status=all')).length, 4);
  assert.deepEqual(await names('?checkedIn=true'), ['Plavi (A+B)']);
  assert.deepEqual(await names('?checkedIn=false'), ['Zeleni.*', 'Čvrsti']);
  // Pretraga: naziv, kontakt, članovi; bez obzira na velika slova i dijakritiku u nazivu.
  assert.deepEqual(await names('?q=plavi'), ['Plavi (A+B)']);
  assert.deepEqual(await names('?q=222%203333'), ['Plavi (A+B)']);
  assert.deepEqual(await names(`?q=${encodeURIComponent('šimić')}`), ['Plavi (A+B)']);
  assert.deepEqual(await names('?q=cvrsti'), ['Čvrsti']);
  // Znakovi regularnih izraza se tretiraju doslovno.
  assert.deepEqual(await names(`?q=${encodeURIComponent('.*')}`), ['Zeleni.*']);
  assert.deepEqual(await names(`?q=${encodeURIComponent('(A+B)')}`), ['Plavi (A+B)']);
  assert.deepEqual(await names(`?q=${encodeURIComponent('^')}`), []);
  const evil = await list(O, `?q=${encodeURIComponent('(a+)+$[')}`);
  assert.equal(evil.status, 200);
  assert.deepEqual(evil.body.items, []);
  assert.equal(c.status, 'waitlist');
});

test('prijave: izmjena ima istu validaciju kao prijava, osvježava ključeve i prijavljuje duplikate', async () => {
  const O = w.orgadmin.token;
  const a = await h.signup('org-a', w.kosarka, { nazivTima: 'Plavi', odgovornaOsoba: '091 111 1111' });
  const b = await h.signup('org-a', w.kosarka, { nazivTima: 'Crveni', odgovornaOsoba: '091 222 2222' });
  const path = `/admin/teams/${b.id}`;

  const ok = await h.api('PATCH', path, { token: O, body: { nazivTima: ' Bijeli ', email: 'B@X.hr', clanovi: [' Ana ', 'Ivo', 'Maja'], status: 'cancelled', manageToken: 'x', sport: String(w.tenis._id) } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.nazivTima, 'Bijeli');
  assert.equal(ok.body.email, 'b@x.hr');
  assert.deepEqual(ok.body.clanovi, ['Ana', 'Ivo', 'Maja']);
  assert.equal(ok.body.status, 'confirmed');
  assert.equal(ok.body.sport.id, String(w.kosarka._id));
  const stored = await Team.findById(b.id);
  assert.equal(stored.nazivKey, 'bijeli');
  assert.equal(stored.manageToken, b.manageToken);

  const dupName = await h.api('PATCH', path, { token: O, body: { nazivTima: 'PLAVI' } });
  assert.equal(dupName.status, 409);
  assert.equal(dupName.body.error.code, 'duplicate_team');
  const dupContact = await h.api('PATCH', path, { token: O, body: { odgovornaOsoba: '0911111111' } });
  assert.equal(dupContact.status, 409);
  assert.equal(dupContact.body.error.code, 'duplicate_contact');
  // Stari naziv je slobodan nakon preimenovanja.
  assert.equal((await h.api('POST', '/public/org-a/teams', { body: h.signupBody(w.kosarka, { nazivTima: 'Crveni' }) })).status, 201);

  for (const [body, field] of [
    [{ nazivTima: '' }, 'nazivTima'],
    [{ odgovornaOsoba: 'x'.repeat(121) }, 'odgovornaOsoba'],
    [{ email: 'ne' }, 'email'],
    [{ clanovi: ['Sam'] }, 'clanovi'],
    [{ clanovi: ['1', '2', '3', '4', '5'] }, 'clanovi'],
    [{ clanovi: ['Ana', ''] }, 'clanovi'],
  ]) {
    const res = await h.api('PATCH', path, { token: O, body });
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.ok(res.body.error.fields[field]);
  }
  const cleared = await h.api('PATCH', path, { token: O, body: { email: null } });
  assert.equal(cleared.body.email, null);
  assert.equal((await Team.findById(a.id)).nazivTima, 'Plavi');
});

test('prijave: admin storniranje predaje mjesto listi čekanja i idempotentno je', async () => {
  const V = w.voditelj.token;
  const a = await h.signup('org-a', w.kosarka);
  await h.signup('org-a', w.kosarka);
  const c = await h.signup('org-a', w.kosarka);
  const res = await h.api('POST', `/admin/teams/${a.id}/cancel`, { token: V });
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'cancelled');
  assert.ok(res.body.cancelledAt);
  assert.equal((await Team.findById(c.id)).status, 'confirmed');
  assert.equal(await count(w.kosarka), 2);
  const again = await h.api('POST', `/admin/teams/${a.id}/cancel`, { token: V });
  assert.equal(again.status, 200);
  assert.equal(again.body.status, 'cancelled');
  assert.equal(await count(w.kosarka), 2);
  // Storniranje zadnjeg potvrđenog bez liste čekanja oslobađa mjesto.
  await h.api('POST', `/admin/teams/${c.id}/cancel`, { token: V });
  assert.equal(await count(w.kosarka), 1);
  assert.equal(await Team.countDocuments({ sport: w.kosarka._id }), 3);
});

test('prijave: trajno brisanje predaje mjesto ako je tim bio potvrđen', async () => {
  const O = w.orgadmin.token;
  const a = await h.signup('org-a', w.kosarka);
  await h.signup('org-a', w.kosarka);
  const c = await h.signup('org-a', w.kosarka);
  const d = await h.signup('org-a', w.kosarka);
  assert.equal((await h.api('DELETE', `/admin/teams/${a.id}`, { token: O })).status, 204);
  assert.equal(await Team.countDocuments({ _id: a.id }), 0);
  assert.equal((await Team.findById(c.id)).status, 'confirmed');
  assert.equal(await count(w.kosarka), 2);
  // Brisanje tima s liste čekanja ne dira brojač.
  assert.equal((await h.api('DELETE', `/admin/teams/${d.id}`, { token: O })).status, 204);
  assert.equal(await count(w.kosarka), 2);
  assert.equal((await h.api('DELETE', `/admin/teams/${c.id}`, { token: w.superadmin.token })).status, 204);
  assert.equal(await count(w.kosarka), 1);
  assert.equal((await h.api('DELETE', `/admin/teams/${c.id}`, { token: O })).status, 404);
});

test('export: CSV s BOM-om, separatorom ; , zaglavljima i zaštitom od formula', async () => {
  const a = await h.signup('org-a', w.kosarka, { nazivTima: '=HYPERLINK("http://zlo")', odgovornaOsoba: '+385 91 111 2222', email: 'a@x.hr', clanovi: ['Ana; "Beba"', '@Ivo', '-Maja'] });
  await h.signup('org-a', w.kosarka, { nazivTima: 'Obični', odgovornaOsoba: 'Pero Perić' });
  const cancelled = await h.signup('org-a', w.odbojka, { nazivTima: 'Otkazani' });
  await h.api('POST', `/public/manage/${cancelled.manageToken}/cancel`);
  const waiting = await h.signup('org-a', w.kosarka, { nazivTima: 'Čekaju' });
  const checkedInAt = new Date('2027-05-27T13:00:00.000Z');
  await Team.updateOne({ _id: a.id }, { checkedInAt });

  const res = await h.api('GET', `/admin/events/${w.event._id}/teams/export`, { token: w.orgadmin.token });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'text/csv; charset=utf-8');
  assert.match(res.headers.get('content-disposition'), /^attachment; filename="prijave-turnir-a\.csv"$/);
  const raw = Buffer.from(await (await fetch(`${h.baseUrl()}/api/admin/events/${w.event._id}/teams/export`, { headers: { authorization: `Bearer ${w.orgadmin.token}` } })).arrayBuffer());
  assert.deepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf]);

  const lines = raw.toString('utf8').slice(1).split('\r\n');
  assert.equal(lines[0], 'Dan;Sport;Status;Naziv tima;Kontakt;Email;Članovi;Prijavljen;Pristigao');
  assert.equal(lines.length, 5); // zaglavlje + 3 tima + prazno iza zadnjeg CRLF
  assert.equal(lines[4], '');
  const created = (await Team.findById(a.id)).createdAt.toISOString();
  assert.equal(
    lines[1],
    `Dan 1;Košarka;Potvrđen;"'=HYPERLINK(""http://zlo"")";'+385 91 111 2222;a@x.hr;"Ana; ""Beba"", @Ivo, -Maja";${created};${checkedInAt.toISOString()}`
  );
  assert.match(lines[2], /^Dan 1;Košarka;Potvrđen;Obični;Pero Perić;;/);
  assert.match(lines[3], /^Dan 1;Košarka;Lista čekanja;Čekaju;/);
  assert.equal(waiting.status, 'waitlist');

  // Isti filtri kao lista.
  const all = await h.api('GET', `/admin/events/${w.event._id}/teams/export?status=cancelled`, { token: w.orgadmin.token });
  assert.match(all.text, /Dan 2;Odbojka;Storniran;Otkazani;/);
  assert.equal(all.text.split('\r\n').length, 3);
  // Članovi koji počinju opasnim znakom dobivaju prefiks.
  await h.api('PATCH', `/admin/teams/${a.id}`, { token: w.orgadmin.token, body: { clanovi: ['@prvi', 'drugi'] } });
  const again = await h.api('GET', `/admin/events/${w.event._id}/teams/export?checkedIn=true`, { token: w.orgadmin.token });
  assert.ok(again.text.includes(";'@prvi, drugi;"));
  assert.equal((await h.api('GET', `/admin/events/${w.event._id}/teams/export?status=x`, { token: w.orgadmin.token })).status, 400);
});

test('check-in: skeniranje, ponovljeno skeniranje, ručno označavanje i poništavanje', async () => {
  const V = w.voditelj.token;
  const a = await h.signup('org-a', w.kosarka);
  const first = await h.api('POST', '/admin/check-in', { token: V, body: { qrToken: a.qrToken } });
  assert.equal(first.status, 200);
  assert.equal(first.body.alreadyCheckedIn, false);
  assert.ok(first.body.team.checkedInAt);
  assert.equal(first.body.team.id, a.id);
  assert.equal('manageToken' in first.body.team, false);

  const second = await h.api('POST', '/admin/check-in', { token: V, body: { qrToken: a.qrToken } });
  assert.equal(second.status, 200);
  assert.equal(second.body.alreadyCheckedIn, true);
  assert.equal(second.body.team.checkedInAt, first.body.team.checkedInAt);
  const manual = await h.api('POST', `/admin/teams/${a.id}/check-in`, { token: V });
  assert.equal(manual.body.alreadyCheckedIn, true);
  assert.equal(manual.body.team.checkedInAt, first.body.team.checkedInAt);

  const undo = await h.api('DELETE', `/admin/teams/${a.id}/check-in`, { token: V });
  assert.equal(undo.status, 200);
  assert.equal(undo.body.team.checkedInAt, null);
  assert.equal(undo.body.alreadyCheckedIn, false);
  const redo = await h.api('POST', `/admin/teams/${a.id}/check-in`, { token: V });
  assert.equal(redo.body.alreadyCheckedIn, false);
  assert.ok(redo.body.team.checkedInAt);

  // manageToken ne vrijedi kao QR kod; nepoznat i neispravan token.
  assert.equal((await h.api('POST', '/admin/check-in', { token: V, body: { qrToken: a.manageToken } })).status, 404);
  assert.equal((await h.api('POST', '/admin/check-in', { token: V, body: { qrToken: 'nepoznato' } })).status, 404);
  assert.equal((await h.api('POST', '/admin/check-in', { token: V, body: { qrToken: { $ne: null } } })).status, 400);
  assert.equal((await h.api('POST', '/admin/check-in', { token: V, body: {} })).status, 400);
});

test('check-in: 20 paralelnih skeniranja, točno jedno nije alreadyCheckedIn', async () => {
  const a = await h.signup('org-a', w.kosarka);
  const results = await Promise.all(Array.from({ length: 20 }, () => h.api('POST', '/admin/check-in', { token: w.orgadmin.token, body: { qrToken: a.qrToken } })));
  assert.ok(results.every((r) => r.status === 200));
  assert.equal(results.filter((r) => r.body.alreadyCheckedIn === false).length, 1);
  assert.equal(new Set(results.map((r) => r.body.team.checkedInAt)).size, 1);
});

test('check-in: tim na listi čekanja ili storniran daje 409 s jasnom porukom; isključena funkcija 403', async () => {
  const O = w.orgadmin.token;
  await h.signup('org-a', w.kosarka);
  const b = await h.signup('org-a', w.kosarka);
  const waiting = await h.signup('org-a', w.kosarka);
  const onList = await h.api('POST', '/admin/check-in', { token: O, body: { qrToken: waiting.qrToken } });
  assert.equal(onList.status, 409);
  assert.equal(onList.body.error.code, 'conflict');
  assert.match(onList.body.error.message, /listi čekanja/);
  assert.equal(onList.body.error.reason, 'waitlist');

  const gone = await h.signup('org-a', w.tenis);
  await h.api('POST', `/admin/teams/${gone.id}/cancel`, { token: O });
  const cancelled = await h.api('POST', `/admin/teams/${gone.id}/check-in`, { token: O });
  assert.equal(cancelled.status, 409);
  assert.match(cancelled.body.error.message, /stornirana/);
  assert.equal(cancelled.body.error.reason, 'cancelled');
  const scanned = await h.api('POST', '/admin/check-in', { token: O, body: { qrToken: gone.qrToken } });
  assert.equal(scanned.status, 409);
  assert.equal(scanned.body.error.reason, 'cancelled');
  assert.equal((await Team.findById(gone.id)).checkedInAt, null);

  await h.api('PATCH', `/admin/events/${w.event._id}`, { token: O, body: { features: { checkIn: false } } });
  for (const [method, path, body] of [
    ['POST', '/admin/check-in', { qrToken: b.qrToken }],
    ['POST', `/admin/teams/${b.id}/check-in`],
    ['DELETE', `/admin/teams/${b.id}/check-in`],
  ]) {
    const res = await h.api(method, path, { token: O, body });
    assert.equal(res.status, 403, `${method} ${path}`);
    assert.equal(res.body.error.code, 'feature_disabled');
  }
  assert.equal((await Team.findById(b.id)).checkedInAt, null);
});

test('storniranje s uključenim emailom upisuje posao; brisanje tima uklanja njegove neposlane emailove', async () => {
  const O = w.orgadmin.token;
  await h.api('PATCH', `/admin/events/${w.event._id}`, { token: O, body: { features: { email: true } } });
  const a = await h.signup('org-a', w.kosarka, { email: 'a@x.hr' });
  await h.api('POST', `/admin/teams/${a.id}/cancel`, { token: O });
  assert.deepEqual((await EmailJob.find({ team: a.id }).sort({ createdAt: 1 })).map((j) => j.type), ['confirmed', 'cancelled']);
  await h.api('DELETE', `/admin/teams/${a.id}`, { token: O });
  assert.equal(await EmailJob.countDocuments({ team: a.id }), 0);
});

test('greške ne otkrivaju interne poruke', async () => {
  const { Event } = require('../models');
  const original = Event.findById;
  const silenced = console.error;
  console.error = () => {};
  Event.findById = () => {
    throw new Error('tajna interna poruka mongodb://korisnik:lozinka@host');
  };
  try {
    const res = await h.api('GET', `/admin/events/${w.event._id}`, { token: w.orgadmin.token });
    assert.equal(res.status, 500);
    assert.deepEqual(res.body, { error: { code: 'internal', message: 'Greška na serveru' } });
  } finally {
    Event.findById = original;
    console.error = silenced;
  }
});
