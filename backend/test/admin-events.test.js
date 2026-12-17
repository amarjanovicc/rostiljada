const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { Event, Day, Sport, Team, User, EmailJob } = require('../models');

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
    const res = await h.api(method, path, { token: actors()[who], body: typeof body === 'function' ? body() : body });
    assert.equal(res.status, status, `${method} ${path} kao ${who}: ${res.text}`);
    if (status >= 400) assert.ok(res.body.error.code);
  }
}
let n = 0;
const uniq = (prefix) => `${prefix}-${(n += 1)}`;

test('eventi, dani, sportovi: matrica ovlasti (druga organizacija dobiva 404, voditelj samo čita)', async () => {
  const e = String(w.event._id);
  const d = String(w.dan1._id);
  const s = String(w.kosarka._id);
  await matrix('GET', '/admin/events', undefined, { S: 200, O: 200, V: 200, X: 200, N: 401 });
  await matrix('GET', `/admin/events/${e}`, undefined, { S: 200, O: 200, V: 200, X: 404, N: 401 });
  await matrix('PATCH', `/admin/events/${e}`, { naziv: 'Novi' }, { S: 200, O: 200, V: 403, X: 404, N: 401 });
  await matrix('POST', '/admin/events', () => ({ naziv: 'E', slug: uniq('e'), organizationId: String(w.org._id) }), { S: 201, O: 201, V: 403, N: 401 });
  await matrix('POST', `/admin/events/${e}/status`, { status: 'active' }, { S: 200, O: 200, V: 403, X: 404, N: 401 });
  await matrix('POST', `/admin/events/${e}/duplicate`, () => ({ naziv: 'Kopija', slug: uniq('kopija') }), { S: 201, O: 201, V: 403, X: 404, N: 401 });
  await matrix('DELETE', `/admin/events/${e}`, undefined, { V: 403, X: 404, N: 401 });

  await matrix('POST', `/admin/events/${e}/days`, () => ({ naziv: uniq('Dan') }), { S: 201, O: 201, V: 403, X: 404, N: 401 });
  await matrix('PATCH', `/admin/days/${d}`, { redoslijed: 0 }, { S: 200, O: 200, V: 403, X: 404, N: 401 });
  await matrix('PUT', `/admin/events/${e}/days/order`, { ids: [] }, { V: 403, X: 404, N: 401 });
  await matrix('DELETE', `/admin/days/${d}`, undefined, { V: 403, X: 404, N: 401 });

  await matrix('POST', `/admin/days/${d}/sports`, () => ({ naziv: uniq('Sport'), maxClanovi: 3, maxTimovi: 4 }), { S: 201, O: 201, V: 403, X: 404, N: 401 });
  await matrix('PATCH', `/admin/sports/${s}`, { opis: 'x' }, { S: 200, O: 200, V: 403, X: 404, N: 401 });
  await matrix('PUT', `/admin/days/${d}/sports/order`, { ids: [] }, { V: 403, X: 404, N: 401 });
  await matrix('DELETE', `/admin/sports/${s}`, undefined, { V: 403, X: 404, N: 401 });

  // Neispravan ObjectId u putanji je 404, ne 500.
  for (const [method, path] of [['GET', '/admin/events/x'], ['PATCH', '/admin/days/x'], ['PATCH', '/admin/sports/x'], ['POST', '/admin/days/x/sports'], ['POST', '/admin/events/123/days']]) {
    const res = await h.api(method, path, { token: w.superadmin.token, body: method === 'GET' ? undefined : {} });
    assert.equal(res.status, 404, `${method} ${path}`);
    assert.equal(res.body.error.code, 'not_found');
  }
  assert.equal(await Sport.countDocuments({ _id: w.kosarka._id }), 1);
});

test('eventi: lista po organizaciji i statusu, sa statistikom', async () => {
  await Event.create({ organization: w.org._id, naziv: 'Stari', slug: 'stari', status: 'archived' });
  const a = await h.signup('org-a', w.kosarka);
  await h.signup('org-a', w.kosarka);
  await h.signup('org-a', w.kosarka);
  const t = await h.signup('org-a', w.tenis);
  await h.api('POST', `/public/manage/${t.manageToken}/cancel`);
  await Team.updateOne({ _id: a.id }, { checkedInAt: new Date() });

  const mine = await h.api('GET', '/admin/events', { token: w.orgadmin.token });
  assert.deepEqual(mine.body.items.map((e) => e.slug).sort(), ['stari', 'turnir-a']);
  const active = mine.body.items.find((e) => e.slug === 'turnir-a');
  assert.deepEqual(active.stats, { confirmed: 2, waitlist: 1, cancelled: 1, checkedIn: 1 });
  assert.deepEqual(active.organization, { id: String(w.org._id), naziv: 'Org A', slug: 'org-a' });
  assert.equal(active.status, 'active');
  assert.ok(active.createdAt && active.theme.bg && active.features);

  // organizationId druge organizacije orgadminu ne širi doseg.
  const tried = await h.api('GET', `/admin/events?organizationId=${w.orgB._id}`, { token: w.orgadmin.token });
  assert.ok(tried.body.items.every((e) => e.organization.slug === 'org-a'));
  const archived = await h.api('GET', '/admin/events?status=archived', { token: w.orgadmin.token });
  assert.deepEqual(archived.body.items.map((e) => e.slug), ['stari']);
  assert.equal((await h.api('GET', '/admin/events?status=nesto', { token: w.orgadmin.token })).status, 400);

  const all = await h.api('GET', '/admin/events', { token: w.superadmin.token });
  assert.equal(all.body.items.length, 3);
  const onlyB = await h.api('GET', `/admin/events?organizationId=${w.orgB._id}`, { token: w.superadmin.token });
  assert.deepEqual(onlyB.body.items.map((e) => e.slug), ['turnir-b']);

  // Voditelj u statistici vidi samo svoje sportove (košarka).
  const vod = await h.api('GET', `/admin/events/${w.event._id}`, { token: w.voditelj.token });
  assert.deepEqual(vod.body.stats, { confirmed: 2, waitlist: 1, cancelled: 0, checkedIn: 1 });
});

test('event: detalj s danima i sportovima (i neaktivnim), brojačima i listom čekanja', async () => {
  await Sport.updateOne({ _id: w.tenis._id }, { aktivan: false });
  for (let i = 0; i < 3; i += 1) await h.signup('org-a', w.kosarka);
  const res = await h.api('GET', `/admin/events/${w.event._id}`, { token: w.voditelj.token });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.days.map((d) => d.naziv), ['Dan 1', 'Dan 2']);
  assert.deepEqual(res.body.days[0].theme, { bg: '#e6f7ff' });
  assert.equal(res.body.days[1].theme, null);
  const [kosarka, tenis] = res.body.days[0].sports;
  assert.equal(kosarka.confirmedCount, 2);
  assert.equal(kosarka.waitlistCount, 1);
  assert.equal(kosarka.full, true);
  assert.equal(tenis.aktivan, false);
  assert.equal(kosarka.day, String(w.dan1._id));
});

test('event: kreiranje je uvijek draft; validacija; zauzet slug', async () => {
  const O = w.orgadmin.token;
  const res = await h.api('POST', '/admin/events', {
    token: O,
    body: {
      naziv: 'Turnir 2028', slug: 'Turnir-2028', status: 'active', organizationId: String(w.orgB._id),
      opensAt: '2028-05-20T18:00:00.000Z', closesAt: '2028-05-25T22:00:00.000Z',
      texts: { naslov: 'Naslov', intro: 'Uvod' }, theme: { bg: '#000', labelColor: 'rgb(1, 2, 3)' },
      logoUrl: 'https://primjer.hr/logo.png', sponsorLogos: [{ url: 'https://primjer.hr/s.png', alt: 'Sponzor' }],
      social: { instagram: 'https://instagram.com/x' }, contactEmail: 'Kontakt@Primjer.hr',
      features: { waitlist: false, checkIn: true, email: true },
    },
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.status, 'draft');
  assert.equal(res.body.slug, 'turnir-2028');
  assert.equal(res.body.organization.slug, 'org-a');
  assert.equal(res.body.opensAt, '2028-05-20T18:00:00.000Z');
  assert.deepEqual(res.body.texts, { naslov: 'Naslov', podnaslov: '', intro: 'Uvod', footer: '' });
  assert.equal(res.body.theme.bg, '#000');
  assert.equal(res.body.theme.labelColor, 'rgb(1, 2, 3)');
  assert.deepEqual(res.body.sponsorLogos, [{ url: 'https://primjer.hr/s.png', alt: 'Sponzor' }]);
  assert.deepEqual(res.body.social, { instagram: 'https://instagram.com/x', facebook: null, youtube: null, web: null });
  assert.equal(res.body.contactEmail, 'kontakt@primjer.hr');
  assert.deepEqual(res.body.features, { waitlist: false, checkIn: true, email: true });
  assert.deepEqual(res.body.stats, { confirmed: 0, waitlist: 0, cancelled: 0, checkedIn: 0 });

  assert.equal((await h.api('POST', '/admin/events', { token: O, body: { naziv: 'Opet', slug: 'turnir-2028' } })).status, 409);
  // Isti slug u drugoj organizaciji je dozvoljen.
  assert.equal((await h.api('POST', '/admin/events', { token: w.other.token, body: { naziv: 'Njihov', slug: 'turnir-2028' } })).status, 201);
  assert.equal((await h.api('POST', '/admin/events', { token: w.superadmin.token, body: { naziv: 'Bez org', slug: 'bez-org' } })).status, 400);

  const bad = [
    [{ slug: 'bez-naziva' }, 'naziv'],
    [{ naziv: 'Bez sluga' }, 'slug'],
    [{ naziv: 'X', slug: 'Ne valja' }, 'slug'],
    [{ naziv: 'X', slug: 'x1', opensAt: 'sutra' }, 'opensAt'],
    [{ naziv: 'X', slug: 'x2', opensAt: '2028-01-02T00:00:00Z', closesAt: '2028-01-01T00:00:00Z' }, 'closesAt'],
    [{ naziv: 'X', slug: 'x3', theme: { bg: 'url(https://zlo.example/x.png)' } }, 'theme.bg'],
    [{ naziv: 'X', slug: 'x4', logoUrl: 'javascript:alert(1)' }, 'logoUrl'],
    [{ naziv: 'X', slug: 'x5', social: { web: 'nije link' } }, 'social.web'],
    [{ naziv: 'X', slug: 'x6', sponsorLogos: [{ alt: 'bez url-a' }] }, 'sponsorLogos.0.url'],
    [{ naziv: 'X', slug: 'x7', features: { email: 'da' } }, 'features.email'],
    [{ naziv: 'X', slug: 'x8', contactEmail: 'nije-email' }, 'contactEmail'],
    [{ naziv: 'X', slug: 'x9', texts: 'tekst' }, 'texts'],
  ];
  for (const [body, field] of bad) {
    const r = await h.api('POST', '/admin/events', { token: O, body });
    assert.equal(r.status, 400, `${field}: ${r.text}`);
    assert.ok(r.body.error.fields[field], `${field}: ${r.text}`);
  }
});

test('event: PATCH mijenja samo poslana polja; status i organizacija se ignoriraju', async () => {
  const O = w.orgadmin.token;
  const path = `/admin/events/${w.event._id}`;
  await h.api('PATCH', path, { token: O, body: { texts: { naslov: 'Jedan', footer: 'Dva' }, social: { web: 'https://a.hr' }, logoUrl: 'https://primjer.hr/logo.png' } });
  const res = await h.api('PATCH', path, {
    token: O, body: { texts: { naslov: 'Promijenjen' }, features: { checkIn: false }, status: 'archived', organization: String(w.orgB._id), confirmedCount: 5, social: { web: null } },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.texts, { naslov: 'Promijenjen', podnaslov: '', intro: '', footer: 'Dva' });
  assert.deepEqual(res.body.features, { waitlist: true, checkIn: false, email: false });
  assert.equal(res.body.status, 'active');
  assert.equal(res.body.organization.slug, 'org-a');
  assert.equal(res.body.social.web, null);
  assert.equal(res.body.logoUrl, 'https://primjer.hr/logo.png');
  const cleared = await h.api('PATCH', path, { token: O, body: { logoUrl: null, theme: null, closesAt: '2030-01-01T00:00:00Z' } });
  assert.equal(cleared.body.logoUrl, null);
  assert.equal(cleared.body.closesAt, '2030-01-01T00:00:00.000Z');
  const bad = await h.api('PATCH', path, { token: O, body: { opensAt: '2031-01-01T00:00:00Z' } });
  assert.equal(bad.status, 400);
  assert.ok(bad.body.error.fields.closesAt);
});

test('event: status; aktivacija uz postojeći aktivan event je 409', async () => {
  const O = w.orgadmin.token;
  const draft = (await h.api('POST', '/admin/events', { token: O, body: { naziv: 'Sljedeći', slug: 'sljedeci' } })).body;
  const clash = await h.api('POST', `/admin/events/${draft.id}/status`, { token: O, body: { status: 'active' } });
  assert.equal(clash.status, 409);
  assert.equal(clash.body.error.code, 'conflict');
  assert.equal((await h.api('POST', `/admin/events/${draft.id}/status`, { token: O, body: { status: 'objavljen' } })).status, 400);
  assert.equal((await h.api('POST', `/admin/events/${draft.id}/status`, { token: O, body: {} })).status, 400);

  await h.api('GET', '/public/org-a');
  assert.equal((await h.api('POST', `/admin/events/${w.event._id}/status`, { token: O, body: { status: 'archived' } })).body.status, 'archived');
  assert.equal((await h.api('GET', '/public/org-a')).body.event, null);
  const activated = await h.api('POST', `/admin/events/${draft.id}/status`, { token: O, body: { status: 'active' } });
  assert.equal(activated.status, 200);
  assert.equal((await h.api('GET', '/public/org-a')).body.event.id, draft.id);
});

test('event: dupliciranje kopira dane i sportove kao draft, bez prijava i s brojačima na nuli', async () => {
  const O = w.orgadmin.token;
  for (let i = 0; i < 3; i += 1) await h.signup('org-a', w.kosarka);
  await Sport.updateOne({ _id: w.tenis._id }, { aktivan: false });
  const res = await h.api('POST', `/admin/events/${w.event._id}/duplicate`, { token: O, body: { naziv: 'Turnir 2028', slug: 'turnir-2028' } });
  assert.equal(res.status, 201);
  assert.equal(res.body.status, 'draft');
  assert.notEqual(res.body.id, String(w.event._id));
  assert.deepEqual(res.body.features, { waitlist: true, checkIn: true, email: false });
  assert.deepEqual(res.body.stats, { confirmed: 0, waitlist: 0, cancelled: 0, checkedIn: 0 });

  const detail = (await h.api('GET', `/admin/events/${res.body.id}`, { token: O })).body;
  assert.deepEqual(detail.days.map((d) => [d.naziv, d.sports.map((s) => s.naziv)]), [['Dan 1', ['Košarka', 'Tenis']], ['Dan 2', ['Odbojka']]]);
  assert.deepEqual(detail.days[0].theme, { bg: '#e6f7ff' });
  const copy = detail.days[0].sports[0];
  assert.notEqual(copy.id, String(w.kosarka._id));
  assert.equal(copy.confirmedCount, 0);
  assert.equal(copy.waitlistCount, 0);
  assert.equal(copy.maxTimovi, 2);
  assert.equal(detail.days[0].sports[1].aktivan, false);
  assert.equal((await Sport.findById(copy.id)).waitlistSeq, 0);
  assert.equal(await Team.countDocuments({ event: res.body.id }), 0);
  // Izvornik je netaknut.
  assert.equal((await Sport.findById(w.kosarka._id)).confirmedCount, 2);

  assert.equal((await h.api('POST', `/admin/events/${w.event._id}/duplicate`, { token: O, body: { naziv: 'Opet', slug: 'turnir-2028' } })).status, 409);
  assert.equal((await h.api('POST', `/admin/events/${w.event._id}/duplicate`, { token: O, body: { naziv: 'Bez sluga' } })).status, 400);
  assert.equal(await Event.countDocuments({ organization: w.org._id }), 2);
});

test('event: brisanje samo za draft bez prijava', async () => {
  const O = w.orgadmin.token;
  assert.equal((await h.api('DELETE', `/admin/events/${w.event._id}`, { token: O })).status, 409);
  const draft = (await h.api('POST', `/admin/events/${w.event._id}/duplicate`, { token: O, body: { naziv: 'K', slug: 'k' } })).body;
  const sport = await Sport.findOne({ event: draft.id });
  await Team.create({ event: draft.id, day: sport.day, sport: sport._id, nazivTima: 'T', odgovornaOsoba: 'o', clanovi: ['a'], status: 'cancelled' });
  const withTeams = await h.api('DELETE', `/admin/events/${draft.id}`, { token: O });
  assert.equal(withTeams.status, 409);
  await Team.deleteMany({ event: draft.id });
  assert.equal((await h.api('DELETE', `/admin/events/${draft.id}`, { token: O })).status, 204);
  assert.equal(await Day.countDocuments({ event: draft.id }), 0);
  assert.equal(await Sport.countDocuments({ event: draft.id }), 0);
  assert.equal(await Sport.countDocuments({ event: w.event._id }), 3);
});

test('dani: kreiranje, dupli naziv, izmjena, tema null, redoslijed, brisanje', async () => {
  const O = w.orgadmin.token;
  const e = String(w.event._id);
  const created = await h.api('POST', `/admin/events/${e}/days`, { token: O, body: { naziv: 'Dan 3', datum: '2027-05-29', theme: { bg: '#fff000' } } });
  assert.equal(created.status, 201);
  assert.equal(created.body.redoslijed, 2);
  assert.equal(created.body.datum, '2027-05-29T00:00:00.000Z');
  assert.deepEqual(created.body.theme, { bg: '#fff000' });
  assert.equal(created.body.event, e);

  const dup = await h.api('POST', `/admin/events/${e}/days`, { token: O, body: { naziv: 'Dan 3' } });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.error.code, 'conflict');
  assert.equal((await h.api('POST', `/admin/events/${e}/days`, { token: O, body: {} })).status, 400);
  assert.equal((await h.api('POST', `/admin/events/${e}/days`, { token: O, body: { naziv: 'X', theme: { bg: 'expression(1)' } } })).status, 400);
  assert.equal((await h.api('PATCH', `/admin/days/${created.body.id}`, { token: O, body: { naziv: 'Dan 1' } })).status, 409);

  // theme: null vraća dan na temu eventa.
  const reset = await h.api('PATCH', `/admin/days/${w.dan1._id}`, { token: O, body: { theme: null, datum: null } });
  assert.equal(reset.body.theme, null);
  assert.equal(reset.body.datum, null);
  const pub = (await h.api('GET', '/public/org-a')).body;
  assert.equal(pub.days[0].theme.bg, pub.event.theme.bg);

  const ids = [created.body.id, String(w.dan2._id), String(w.dan1._id)];
  const order = await h.api('PUT', `/admin/events/${e}/days/order`, { token: O, body: { ids } });
  assert.equal(order.status, 200);
  assert.deepEqual(order.body.items.map((d) => d.id), ids);
  assert.deepEqual((await h.api('GET', '/public/org-a')).body.days.map((d) => d.naziv), ['Dan 3', 'Dan 2', 'Dan 1']);
  for (const bad of [{ ids: ids.slice(0, 2) }, { ids: [...ids.slice(0, 2), String(w.danB._id)] }, { ids: 'x' }, {}, { ids: [ids[0], ids[0], ids[1]] }]) {
    assert.equal((await h.api('PUT', `/admin/events/${e}/days/order`, { token: O, body: bad })).status, 400, JSON.stringify(bad));
  }

  assert.equal((await h.api('DELETE', `/admin/days/${w.dan1._id}`, { token: O })).status, 409);
  assert.equal((await h.api('DELETE', `/admin/days/${created.body.id}`, { token: O })).status, 204);
  assert.equal(await Day.countDocuments({ event: e }), 2);
});

test('sportovi: kreiranje, validacija, dupli naziv, redoslijed, brisanje', async () => {
  const O = w.orgadmin.token;
  const d = String(w.dan1._id);
  const created = await h.api('POST', `/admin/days/${d}/sports`, {
    token: O, body: { naziv: 'Šah', voditelj: 'Iva', vrijeme: '10h', lokacija: 'Dvorana', opis: 'Brzopotezni', minClanovi: 1, maxClanovi: 2, maxTimovi: 8, confirmedCount: 7, waitlistSeq: 9, event: 'x' },
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.confirmedCount, 0);
  assert.equal(created.body.redoslijed, 2);
  assert.equal(created.body.aktivan, true);
  assert.equal(created.body.event, String(w.event._id));
  assert.equal(created.body.day, d);
  assert.equal((await Sport.findById(created.body.id)).waitlistSeq, 0);

  assert.equal((await h.api('POST', `/admin/days/${d}/sports`, { token: O, body: { naziv: 'Šah', maxClanovi: 2, maxTimovi: 8 } })).status, 409);
  // Isti naziv u drugom danu je dozvoljen.
  assert.equal((await h.api('POST', `/admin/days/${w.dan2._id}/sports`, { token: O, body: { naziv: 'Šah', maxClanovi: 2, maxTimovi: 8 } })).status, 201);
  const bad = [
    [{ maxClanovi: 2, maxTimovi: 8 }, 'naziv'],
    [{ naziv: 'A', maxTimovi: 8 }, 'maxClanovi'],
    [{ naziv: 'B', maxClanovi: 2 }, 'maxTimovi'],
    [{ naziv: 'C', maxClanovi: 2, maxTimovi: -1 }, 'maxTimovi'],
    [{ naziv: 'D', maxClanovi: 2.5, maxTimovi: 1 }, 'maxClanovi'],
    [{ naziv: 'E', maxClanovi: '2', maxTimovi: 1 }, 'maxClanovi'],
    [{ naziv: 'F', minClanovi: 5, maxClanovi: 3, maxTimovi: 1 }, 'maxClanovi'],
    [{ naziv: 'G', maxClanovi: 2, maxTimovi: 1, aktivan: 'da' }, 'aktivan'],
  ];
  for (const [body, field] of bad) {
    const r = await h.api('POST', `/admin/days/${d}/sports`, { token: O, body });
    assert.equal(r.status, 400, `${field}: ${r.text}`);
    assert.ok(r.body.error.fields[field], `${field}: ${r.text}`);
  }
  const minOverMax = await h.api('PATCH', `/admin/sports/${w.kosarka._id}`, { token: O, body: { minClanovi: 9 } });
  assert.equal(minOverMax.status, 400);

  const ids = [created.body.id, String(w.tenis._id), String(w.kosarka._id)];
  const order = await h.api('PUT', `/admin/days/${d}/sports/order`, { token: O, body: { ids } });
  assert.deepEqual(order.body.items.map((s) => s.id), ids);
  assert.deepEqual((await h.api('GET', '/public/org-a')).body.days[0].sports.map((s) => s.naziv), ['Šah', 'Tenis', 'Košarka']);
  assert.equal((await h.api('PUT', `/admin/days/${d}/sports/order`, { token: O, body: { ids: [...ids.slice(0, 2), String(w.odbojka._id)] } })).status, 400);

  // Brisanje: 409 ako sport ima ijednu prijavu, pa i storniranu.
  const team = await h.signup('org-a', w.tenis);
  await h.api('POST', `/public/manage/${team.manageToken}/cancel`);
  const blocked = await h.api('DELETE', `/admin/sports/${w.tenis._id}`, { token: O });
  assert.equal(blocked.status, 409);
  // Brisanje sporta ga uklanja i iz dodijeljenih sportova voditelja.
  await Team.deleteMany({ sport: w.kosarka._id });
  assert.equal((await h.api('DELETE', `/admin/sports/${w.kosarka._id}`, { token: O })).status, 204);
  assert.deepEqual((await User.findById(w.voditelj.id)).sports, []);
});

test('sport: confirmedCount se ne može upisati; povećanje maxTimovi puni mjesta s liste čekanja po redu', async () => {
  const O = w.orgadmin.token;
  await h.api('PATCH', `/admin/events/${w.event._id}`, { token: O, body: { features: { email: true } } });
  const teams = [];
  for (let i = 0; i < 6; i += 1) teams.push(await h.signup('org-a', w.kosarka, { email: `t${i}@x.hr` }));
  assert.deepEqual(teams.map((t) => t.status), ['confirmed', 'confirmed', 'waitlist', 'waitlist', 'waitlist', 'waitlist']);

  const ignored = await h.api('PATCH', `/admin/sports/${w.kosarka._id}`, { token: O, body: { confirmedCount: 0, waitlistSeq: 0, opis: 'novo' } });
  assert.equal(ignored.body.confirmedCount, 2);
  assert.equal((await Sport.findById(w.kosarka._id)).waitlistSeq, 4);

  const raised = await h.api('PATCH', `/admin/sports/${w.kosarka._id}`, { token: O, body: { maxTimovi: 5 } });
  assert.equal(raised.status, 200);
  assert.equal(raised.body.confirmedCount, 5);
  assert.equal(raised.body.waitlistCount, 1);
  const statuses = async () => Promise.all(teams.map(async (t) => (await Team.findById(t.id)).status));
  assert.deepEqual(await statuses(), ['confirmed', 'confirmed', 'confirmed', 'confirmed', 'confirmed', 'waitlist']);
  assert.deepEqual((await EmailJob.find({ type: 'promoted' }).sort({ createdAt: 1 })).map((j) => j.to), ['t2@x.hr', 't3@x.hr', 't4@x.hr']);
  // Javni odgovor odmah vidi novo stanje.
  const pub = (await h.api('GET', '/public/org-a')).body.days[0].sports[0];
  assert.equal(pub.confirmedCount, 5);
  assert.equal(pub.waitlistCount, 1);

  // Više mjesta nego što ih čeka: brojač ostaje na stvarnom broju.
  const more = await h.api('PATCH', `/admin/sports/${w.kosarka._id}`, { token: O, body: { maxTimovi: 10 } });
  assert.equal(more.body.confirmedCount, 6);
  assert.equal(more.body.full, false);
  assert.equal(await Team.countDocuments({ sport: w.kosarka._id, status: 'confirmed' }), 6);
});

test('sport: smanjenje maxTimovi ne izbacuje nikoga; ponovna aktivacija puni mjesta', async () => {
  const O = w.orgadmin.token;
  await h.api('PATCH', `/admin/sports/${w.kosarka._id}`, { token: O, body: { maxTimovi: 4 } });
  const teams = [];
  for (let i = 0; i < 4; i += 1) teams.push(await h.signup('org-a', w.kosarka));
  const lowered = await h.api('PATCH', `/admin/sports/${w.kosarka._id}`, { token: O, body: { maxTimovi: 2 } });
  assert.equal(lowered.body.confirmedCount, 4);
  assert.equal(lowered.body.full, true);
  assert.equal(await Team.countDocuments({ sport: w.kosarka._id, status: 'confirmed' }), 4);
  const fifth = await h.signup('org-a', w.kosarka);
  assert.equal(fifth.status, 'waitlist');

  // Odustajanje dok je sport iznad kapaciteta: mjesto se predaje sljedećem (brojač se ne mijenja).
  await h.api('POST', `/public/manage/${teams[0].manageToken}/cancel`);
  assert.equal((await Team.findById(fifth.id)).status, 'confirmed');

  // Deaktivacija pa aktivacija s većim kapacitetom: lista čekanja se prazni tek kod aktivacije.
  await h.api('PATCH', `/admin/sports/${w.kosarka._id}`, { token: O, body: { aktivan: false, maxTimovi: 4 } });
  await Team.create({ event: w.event._id, day: w.dan1._id, sport: w.kosarka._id, nazivTima: 'Čeka', odgovornaOsoba: 'ceka', clanovi: ['a', 'b'], status: 'waitlist', waitlistSeq: 99 });
  await h.api('PATCH', `/admin/sports/${w.kosarka._id}`, { token: O, body: { maxTimovi: 6 } });
  assert.equal((await Team.findOne({ nazivTima: 'Čeka' })).status, 'waitlist');
  const on = await h.api('PATCH', `/admin/sports/${w.kosarka._id}`, { token: O, body: { aktivan: true } });
  assert.equal(on.body.confirmedCount, 5);
  assert.equal((await Team.findOne({ nazivTima: 'Čeka' })).status, 'confirmed');
});

test('detalj eventa sadrži defaultTheme iz backend/models/theme.js', async () => {
  const res = await h.api('GET', `/admin/events/${w.event._id}`, { token: w.orgadmin.token });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.defaultTheme, { ...require('../models/theme').DEFAULT_THEME });
  // Samo detalj ga ima: popis eventa ne.
  const list = await h.api('GET', '/admin/events', { token: w.orgadmin.token });
  assert.equal('defaultTheme' in list.body.items[0], false);
});

test('brisanje sporta: 409 vraća prethodni aktivan, a sport s prijavama ostaje nedirnut', async () => {
  const O = w.orgadmin.token;
  await h.signup('org-a', w.tenis);
  for (const aktivan of [true, false]) {
    await Sport.updateOne({ _id: w.tenis._id }, { aktivan });
    const res = await h.api('DELETE', `/admin/sports/${w.tenis._id}`, { token: O });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'conflict');
    const sport = await Sport.findById(w.tenis._id);
    assert.equal(sport.aktivan, aktivan);
    assert.equal(sport.confirmedCount, 1);
  }
  // Sport bez prijava se briše, a javni keš odmah ne prikazuje ni neaktivan ni obrisan sport.
  await h.api('GET', '/public/org-a');
  assert.equal((await h.api('DELETE', `/admin/sports/${w.odbojka._id}`, { token: O })).status, 204);
  assert.equal(await Sport.exists({ _id: w.odbojka._id }), null);
  const names = (await h.api('GET', '/public/org-a')).body.days.flatMap((d) => d.sports.map((s) => s.naziv));
  assert.equal(names.includes('Odbojka'), false);
});

test('brisanje sporta pod valom prijava: nijedna prijava ne ostaje na obrisanom sportu', async () => {
  const O = w.orgadmin.token;
  await Sport.updateOne({ _id: w.tenis._id }, { maxTimovi: 1000 });
  for (let round = 0; round < 8; round += 1) {
    const sport = await Sport.create({ event: w.event._id, day: w.dan1._id, naziv: `Utrka ${round}`, maxClanovi: 1, maxTimovi: 1000, redoslijed: 10 + round });
    require('../lib/publicCache').invalidate();
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    // Prijave su raspoređene kroz ~60 ms, a brisanje stiže u različitom trenutku svake runde.
    const signups = Array.from({ length: 30 }, (_, k) => wait(k * 2).then(() => h.api('POST', '/public/org-a/teams', { body: h.signupBody(sport) })));
    const deletion = wait(round * 8).then(() => h.api('DELETE', `/admin/sports/${sport._id}`, { token: O }));
    const [del, ...results] = await Promise.all([deletion, ...signups]);
    assert.ok([204, 409].includes(del.status), `runda ${round}: ${del.status}`);
    assert.ok(results.every((r) => [201, 404].includes(r.status)), `runda ${round}: ${results.map((r) => r.status)}`);
    const teams = await Team.countDocuments({ sport: sport._id });
    const created = results.filter((r) => r.status === 201).length;
    assert.equal(teams, created, `runda ${round}: svaka uspješna prijava postoji u bazi`);
    const stored = await Sport.findById(sport._id);
    if (del.status === 204) {
      assert.equal(stored, null);
      assert.equal(teams, 0, `runda ${round}: obrisan sport nema prijava`);
    } else {
      assert.equal(stored.aktivan, true);
      assert.equal(stored.confirmedCount, await Team.countDocuments({ sport: sport._id, status: 'confirmed' }));
      assert.ok(teams > 0);
    }
  }
});
