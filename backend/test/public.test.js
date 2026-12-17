const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const config = require('../config');
const { DEFAULT_THEME } = require('../models/theme');
const { Event, Sport, Team, EmailJob, Organization } = require('../models');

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

const post = (body, slug = 'org-a') => h.api('POST', `/public/${slug}/teams`, { body });
const count = async (sport) => (await Sport.findById(sport._id)).confirmedCount;

// ---------- GET /public/:orgSlug ----------

test('javna konfiguracija: oblik odgovora, redoslijed, spojene teme, bez neaktivnih sportova', async () => {
  await Sport.updateOne({ _id: w.tenis._id }, { aktivan: false });
  await Event.updateOne({ _id: w.event._id }, { 'theme.labelColor': '#123456', 'social.instagram': 'https://instagram.com/x' });
  const res = await h.api('GET', '/public/org-a');
  assert.equal(res.status, 200);
  const { body } = res;
  assert.ok(Math.abs(Date.parse(body.serverTime) - Date.now()) < 5000);
  assert.deepEqual(body.organization, { naziv: 'Org A', slug: 'org-a' });
  assert.equal(body.event.id, String(w.event._id));
  assert.equal(body.event.registration, 'open');
  assert.deepEqual(body.event.features, { waitlist: true, checkIn: true, email: false });
  assert.deepEqual(body.event.social, { instagram: 'https://instagram.com/x', facebook: null, youtube: null, web: null });
  assert.equal(body.event.logoUrl, null);
  assert.deepEqual(Object.keys(body.event.theme).sort(), Object.keys(DEFAULT_THEME).sort());
  assert.equal(body.event.theme.labelColor, '#123456');
  assert.equal('status' in body.event, false);

  assert.deepEqual(body.days.map((d) => d.naziv), ['Dan 1', 'Dan 2']);
  // Dan nadjačava event, event nadjačava zadanu temu; uvijek su prisutni svi ključevi.
  assert.equal(body.days[0].theme.bg, '#e6f7ff');
  assert.equal(body.days[0].theme.labelColor, '#123456');
  assert.equal(body.days[1].theme.bg, DEFAULT_THEME.bg);
  assert.equal(Object.keys(body.days[0].theme).length, Object.keys(DEFAULT_THEME).length);
  assert.deepEqual(body.days[0].sports.map((s) => s.naziv), ['Košarka']);
  assert.deepEqual(body.days[0].sports[0], {
    id: String(w.kosarka._id), naziv: 'Košarka', voditelj: '', vrijeme: '15h', lokacija: 'Teren', opis: '',
    minClanovi: 2, maxClanovi: 4, maxTimovi: 2, confirmedCount: 0, waitlistCount: 0, full: false,
  });
  assert.equal(res.text.includes('waitlistSeq'), false);
});

test('javna konfiguracija: upcoming / closed, organizacija bez aktivnog eventa, nepoznat slug', async () => {
  await Event.updateOne({ _id: w.event._id }, { opensAt: new Date(Date.now() + 3600e3) });
  require('../lib/publicCache').invalidate();
  assert.equal((await h.api('GET', '/public/org-a')).body.event.registration, 'upcoming');

  await Event.updateOne({ _id: w.event._id }, { opensAt: null, closesAt: new Date(Date.now() - 1000) });
  require('../lib/publicCache').invalidate();
  assert.equal((await h.api('GET', '/public/org-a')).body.event.registration, 'closed');

  await Organization.create({ naziv: 'Prazna', slug: 'prazna' });
  const empty = await h.api('GET', '/public/prazna');
  assert.equal(empty.status, 200);
  assert.equal(empty.body.event, null);
  assert.deepEqual(empty.body.days, []);

  for (const slug of ['nema-je', 'Ne%20Valja!', '$ne']) {
    const res = await h.api('GET', `/public/${slug}`);
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'not_found');
  }
});

test('keš: javni odgovor se servira iz memorije, a admin izmjena ga odmah poništava', async () => {
  const first = await h.api('GET', '/public/org-a');
  assert.equal(first.body.days[0].sports[0].naziv, 'Košarka');

  // Izmjena mimo API-ja se ne vidi dok keš vrijedi...
  await Sport.updateOne({ _id: w.kosarka._id }, { naziv: 'Mimo API-ja' });
  assert.equal((await h.api('GET', '/public/org-a')).body.days[0].sports[0].naziv, 'Košarka');

  // ...a izmjena kroz admin API se vidi odmah.
  const patched = await h.api('PATCH', `/admin/sports/${w.kosarka._id}`, { token: w.orgadmin.token, body: { naziv: 'Basket' } });
  assert.equal(patched.status, 200);
  assert.equal((await h.api('GET', '/public/org-a')).body.days[0].sports[0].naziv, 'Basket');

  const ev = await h.api('PATCH', `/admin/events/${w.event._id}`, { token: w.orgadmin.token, body: { texts: { naslov: 'Novi naslov' } } });
  assert.equal(ev.status, 200);
  assert.equal((await h.api('GET', '/public/org-a')).body.event.texts.naslov, 'Novi naslov');

  const day = await h.api('PATCH', `/admin/days/${w.dan1._id}`, { token: w.orgadmin.token, body: { naziv: 'Srijeda' } });
  assert.equal(day.status, 200);
  assert.equal((await h.api('GET', '/public/org-a')).body.days[0].naziv, 'Srijeda');
});

test('keš ističe najkasnije nakon 2 sekunde', async () => {
  await h.api('GET', '/public/org-a');
  await Sport.updateOne({ _id: w.kosarka._id }, { naziv: 'Kasnije' });
  await new Promise((resolve) => setTimeout(resolve, 2100));
  assert.equal((await h.api('GET', '/public/org-a')).body.days[0].sports[0].naziv, 'Kasnije');
});

// ---------- POST /public/:orgSlug/teams ----------

test('prijava: 201 s tokenima, potvrđen tim, brojač povećan, bez email posla kad je email isključen', async () => {
  const body = h.signupBody(w.kosarka, { nazivTima: '  Plavi  ', email: 'Tim@Primjer.HR', event: 'x', status: 'cancelled', confirmedCount: 99 });
  const res = await post(body);
  assert.equal(res.status, 201);
  const { team } = res.body;
  assert.equal(team.status, 'confirmed');
  assert.equal(team.waitlistPosition, null);
  assert.equal(team.nazivTima, 'Plavi');
  assert.equal(team.email, 'tim@primjer.hr');
  assert.deepEqual(team.clanovi, body.clanovi);
  assert.deepEqual(team.sport, { id: String(w.kosarka._id), naziv: 'Košarka', vrijeme: '15h', lokacija: 'Teren' });
  assert.deepEqual(team.day, { id: String(w.dan1._id), naziv: 'Dan 1', datum: '2027-05-27T00:00:00.000Z' });
  assert.ok(team.qrToken.length >= 16 && team.manageToken.length >= 24);
  assert.ok(team.createdAt);
  assert.equal(await count(w.kosarka), 1);
  assert.equal(await EmailJob.countDocuments(), 0);
  const stored = await Team.findById(team.id);
  assert.equal(String(stored.event), String(w.event._id));
  assert.equal(String(stored.day), String(w.dan1._id));
});

test('prijava: validacija polja', async () => {
  const base = () => h.signupBody(w.kosarka);
  const cases = [
    [{ ...base(), sportId: undefined }, 'sportId'],
    [{ ...base(), sportId: 'nije-id' }, 'sportId'],
    [{ ...base(), sportId: { $ne: null } }, 'sportId'],
    [{ ...base(), nazivTima: '   ' }, 'nazivTima'],
    [{ ...base(), nazivTima: 'x'.repeat(81) }, 'nazivTima'],
    [{ ...base(), nazivTima: { $gt: '' } }, 'nazivTima'],
    [{ ...base(), odgovornaOsoba: '' }, 'odgovornaOsoba'],
    [{ ...base(), odgovornaOsoba: 'x'.repeat(121) }, 'odgovornaOsoba'],
    [{ ...base(), email: 'nije-email' }, 'email'],
    [{ ...base(), email: `${'a'.repeat(200)}@x.hr` }, 'email'],
    [{ ...base(), clanovi: 'Ana' }, 'clanovi'],
    [{ ...base(), clanovi: ['Ana'] }, 'clanovi'],
    [{ ...base(), clanovi: ['A', 'B', 'C', 'D', 'E'] }, 'clanovi'],
    [{ ...base(), clanovi: ['Ana', '  '] }, 'clanovi'],
    [{ ...base(), clanovi: ['Ana', 5] }, 'clanovi'],
    [{ ...base(), clanovi: ['Ana', 'x'.repeat(81)] }, 'clanovi'],
  ];
  for (const [body, field] of cases) {
    const res = await post(body);
    assert.equal(res.status, 400, `${field}: ${res.text}`);
    assert.equal(res.body.error.code, 'validation');
    assert.ok(res.body.error.fields[field], `${field}: ${res.text}`);
  }
  assert.equal(await Team.countDocuments(), 0);
  assert.equal(await count(w.kosarka), 0);
  assert.equal((await post('{nije json')).body.error.code, 'bad_request');
  const big = await post({ ...base(), nazivTima: 'x'.repeat(60000) });
  assert.equal(big.status, 400);
  assert.equal(big.body.error.code, 'bad_request');
});

test('prijava: 404 za nepoznatu organizaciju, nepoznat sport, sport druge organizacije i neaktivan sport', async () => {
  assert.equal((await post(h.signupBody(w.kosarka), 'nema-je')).status, 404);
  assert.equal((await post(h.signupBody(w.kosarka, { sportId: '0123456789abcdef01234567' }))).status, 404);
  assert.equal((await post(h.signupBody(w.sportB))).status, 404);
  await h.api('PATCH', `/admin/sports/${w.tenis._id}`, { token: w.orgadmin.token, body: { aktivan: false } });
  const inactive = await post(h.signupBody(w.tenis));
  assert.equal(inactive.status, 404);
  assert.equal(inactive.body.error.code, 'not_found');
  assert.equal(await Team.countDocuments(), 0);
});

test('prijava: not_open prije otvaranja (s opensAt), closed nakon zatvaranja i kad event nije aktivan', async () => {
  const token = w.orgadmin.token;
  const opensAt = new Date(Date.now() + 3600e3).toISOString();
  await h.api('PATCH', `/admin/events/${w.event._id}`, { token, body: { opensAt } });
  const early = await post(h.signupBody(w.kosarka));
  assert.equal(early.status, 403);
  assert.equal(early.body.error.code, 'not_open');
  assert.equal(early.body.error.opensAt, opensAt);

  await h.api('PATCH', `/admin/events/${w.event._id}`, { token, body: { opensAt: null, closesAt: new Date(Date.now() - 1000).toISOString() } });
  const late = await post(h.signupBody(w.kosarka));
  assert.equal(late.status, 403);
  assert.equal(late.body.error.code, 'closed');

  await h.api('PATCH', `/admin/events/${w.event._id}`, { token, body: { closesAt: null } });
  assert.equal((await post(h.signupBody(w.kosarka))).status, 201);

  for (const status of ['archived', 'draft']) {
    await h.api('POST', `/admin/events/${w.event._id}/status`, { token, body: { status } });
    const res = await post(h.signupBody(w.kosarka));
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'closed');
  }
  assert.equal(await Team.countDocuments(), 1);
});

test('prijava: popunjen sport s listom čekanja daje waitlist s rednim brojevima', async () => {
  await h.signup('org-a', w.kosarka);
  await h.signup('org-a', w.kosarka);
  const third = await h.signup('org-a', w.kosarka);
  const fourth = await h.signup('org-a', w.kosarka);
  assert.equal(third.status, 'waitlist');
  assert.equal(third.waitlistPosition, 1);
  assert.equal(fourth.waitlistPosition, 2);
  assert.equal(await count(w.kosarka), 2);
  require('../lib/publicCache').invalidate();
  const sport = (await h.api('GET', '/public/org-a')).body.days[0].sports[0];
  assert.equal(sport.confirmedCount, 2);
  assert.equal(sport.waitlistCount, 2);
  assert.equal(sport.full, true);
});

test('prijava: popunjen sport bez liste čekanja daje 409 sport_full i ne upisuje tim', async () => {
  await h.api('PATCH', `/admin/events/${w.event._id}`, { token: w.orgadmin.token, body: { features: { waitlist: false } } });
  await h.signup('org-a', w.kosarka);
  await h.signup('org-a', w.kosarka);
  const res = await post(h.signupBody(w.kosarka));
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'sport_full');
  assert.equal(await Team.countDocuments(), 2);
  assert.equal(await count(w.kosarka), 2);
});

test('prijava: dupli naziv i dupli kontakt daju pravi 409 i vraćaju zauzeto mjesto', async () => {
  await h.signup('org-a', w.kosarka, { nazivTima: 'Plavi', odgovornaOsoba: '091 111 2222' });
  const dupName = await post(h.signupBody(w.kosarka, { nazivTima: '  PLÁVI ' }));
  assert.equal(dupName.status, 409);
  assert.equal(dupName.body.error.code, 'duplicate_team');
  const dupContact = await post(h.signupBody(w.kosarka, { odgovornaOsoba: '0911112222' }));
  assert.equal(dupContact.status, 409);
  assert.equal(dupContact.body.error.code, 'duplicate_contact');
  // Neuspjele prijave nisu potrošile mjesto: ostalo je točno jedno.
  assert.equal(await count(w.kosarka), 1);
  assert.equal((await h.signup('org-a', w.kosarka)).status, 'confirmed');
  assert.equal((await h.signup('org-a', w.kosarka)).status, 'waitlist');
  // Isti naziv smije na drugi sport.
  assert.equal((await post(h.signupBody(w.odbojka, { nazivTima: 'Plavi', odgovornaOsoba: '091 111 2222' }))).status, 201);
});

test('prijava: 30 paralelnih istih prijava, prolazi jedna, brojač je 1', async () => {
  const body = h.signupBody(w.kosarka);
  const results = await Promise.all(Array.from({ length: 30 }, () => post(body)));
  assert.equal(results.filter((r) => r.status === 201).length, 1);
  assert.equal(results.filter((r) => r.status === 409).length, 29);
  assert.equal(await count(w.kosarka), 1);
  assert.equal(await Team.countDocuments(), 1);
});

test('prijava: neuspjelo spremanje nakon zauzimanja mjesta predaje mjesto timu koji čeka', async () => {
  // Jedno slobodno mjesto: A ga zauzme i padne na duplom nazivu, a B je u međuvremenu završio na listi čekanja.
  await h.signup('org-a', w.kosarka, { nazivTima: 'Prvi' });
  const [dup, waiting] = await Promise.all([post(h.signupBody(w.kosarka, { nazivTima: 'Prvi' })), post(h.signupBody(w.kosarka))]);
  assert.equal(dup.status, 409);
  assert.equal(waiting.status, 201);
  const stored = await Team.findById(waiting.body.team.id);
  assert.equal(stored.status, 'confirmed');
  assert.equal(await count(w.kosarka), 2);
  assert.equal(await Team.countDocuments({ sport: w.kosarka._id, status: 'waitlist' }), 0);
});

test('prijava s uključenim emailom: email je obavezan i upisuje se email posao, bez slanja', async () => {
  await h.api('PATCH', `/admin/events/${w.event._id}`, { token: w.orgadmin.token, body: { features: { email: true } } });
  const missing = await post(h.signupBody(w.kosarka));
  assert.equal(missing.status, 400);
  assert.ok(missing.body.error.fields.email);

  await h.signup('org-a', w.kosarka, { email: 'a@x.hr' });
  await h.signup('org-a', w.kosarka, { email: 'b@x.hr' });
  await h.signup('org-a', w.kosarka, { email: 'c@x.hr' });
  const jobs = await EmailJob.find().sort({ createdAt: 1 }).lean();
  assert.deepEqual(jobs.map((j) => [j.to, j.type, j.status]), [
    ['a@x.hr', 'confirmed', 'pending'], ['b@x.hr', 'confirmed', 'pending'], ['c@x.hr', 'waitlist', 'pending'],
  ]);
});

test('prijava radi najviše tri upisa u bazu (brojač, tim, email posao)', async () => {
  const mongoose = require('mongoose');
  await h.api('PATCH', `/admin/events/${w.event._id}`, { token: w.orgadmin.token, body: { features: { email: true } } });
  await h.api('GET', '/public/org-a'); // konfiguracija je u kešu, kao pod valom prijava
  const WRITES = ['insertOne', 'insertMany', 'updateOne', 'updateMany', 'findOneAndUpdate', 'deleteOne', 'deleteMany', 'findOneAndDelete', 'bulkWrite', 'replaceOne'];
  const run = async () => {
    const ops = [];
    mongoose.set('debug', (collection, method) => ops.push(`${collection}.${method}`));
    try {
      const res = await post(h.signupBody(w.tenis, { email: 'x@x.hr' }));
      assert.equal(res.status, 201);
      return { status: res.body.team.status, ops, writes: ops.filter((op) => WRITES.includes(op.split('.')[1])) };
    } finally {
      mongoose.set('debug', false);
    }
  };
  // Potvrđena prijava: točno tri operacije, sve tri su upisi.
  const confirmed = await run();
  assert.equal(confirmed.status, 'confirmed');
  assert.deepEqual(confirmed.ops, ['sports.findOneAndUpdate', 'teams.insertOne', 'emailjobs.insertOne']);

  // Lista čekanja: claimSlot ne nalazi mjesto (ništa ne upisuje), zatim redni broj, tim i email posao.
  await run();
  const before = await Sport.findById(w.tenis._id).lean();
  const waiting = await run();
  assert.equal(waiting.status, 'waitlist');
  assert.deepEqual(waiting.writes, ['sports.findOneAndUpdate', 'sports.findOneAndUpdate', 'teams.insertOne', 'emailjobs.insertOne']);
  const afterDoc = await Sport.findById(w.tenis._id).lean();
  assert.equal(afterDoc.confirmedCount, before.confirmedCount); // prvi findOneAndUpdate (claimSlot) nije ništa promijenio
  assert.equal(afterDoc.waitlistSeq, before.waitlistSeq + 1);
  // Ostalo su čitanja: pozicija na listi i provjera slobodnog mjesta.
  assert.deepEqual(waiting.ops.filter((op) => !waiting.writes.includes(op)).sort(), ['sports.findOne', 'teams.countDocuments']);
});

test('prijava: ograničenje 10/min po IP adresi', async () => {
  config.rateLimit.enabled = true;
  for (let i = 0; i < 10; i += 1) assert.equal((await post(h.signupBody(w.odbojka))).status, 201);
  const blocked = await post(h.signupBody(w.odbojka));
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error.code, 'rate_limited');
  const retry = Number(blocked.headers.get('retry-after'));
  assert.ok(retry >= 1 && retry <= 60);
  // Javni GET nema ograničenje.
  for (let i = 0; i < 30; i += 1) assert.equal((await h.api('GET', '/public/org-a')).status, 200);
  assert.equal(await Team.countDocuments(), 10);
});

// ---------- QR i tajni link ----------

test('dokaz prijave (QR): ne otkriva kontakt, email ni tokene', async () => {
  const team = await h.signup('org-a', w.kosarka, { email: 'tajni@x.hr', odgovornaOsoba: '091 555 7777' });
  const res = await h.api('GET', `/public/teams/${team.qrToken}`);
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(res.body.team).sort(), [
    'checkedInAt', 'clanovi', 'day', 'event', 'nazivTima', 'organization', 'sport', 'status', 'waitlistPosition',
  ]);
  assert.deepEqual(res.body.team.sport, { naziv: 'Košarka', vrijeme: '15h', lokacija: 'Teren' });
  assert.deepEqual(res.body.team.organization, { naziv: 'Org A', slug: 'org-a' });
  assert.equal(res.body.team.event.naziv, 'Turnir A');
  assert.ok(res.body.team.event.theme.bg);
  for (const secret of ['tajni@x.hr', '091 555 7777', team.manageToken, 'manageToken', 'kontaktKey']) {
    assert.equal(res.text.includes(secret), false, secret);
  }
  // manageToken ne radi kao qrToken, a nepoznat token je 404.
  assert.equal((await h.api('GET', `/public/teams/${team.manageToken}`)).status, 404);
  assert.equal((await h.api('GET', '/public/teams/nepoznat-token-123')).status, 404);
});

test('tajni link: prikaz, odustajanje, idempotentnost i predaja mjesta listi čekanja', async () => {
  await h.api('PATCH', `/admin/events/${w.event._id}`, { token: w.orgadmin.token, body: { features: { email: true } } });
  const a = await h.signup('org-a', w.kosarka, { email: 'a@x.hr' });
  await h.signup('org-a', w.kosarka, { email: 'b@x.hr' });
  const c = await h.signup('org-a', w.kosarka, { email: 'c@x.hr' });
  const d = await h.signup('org-a', w.kosarka, { email: 'd@x.hr' });
  assert.equal(d.waitlistPosition, 2);

  const view = await h.api('GET', `/public/manage/${a.manageToken}`);
  assert.equal(view.status, 200);
  assert.equal(view.body.canCancel, true);
  assert.equal(view.body.team.qrToken, a.qrToken);
  assert.equal(view.body.team.email, 'a@x.hr');
  assert.equal(view.body.team.odgovornaOsoba, a.odgovornaOsoba);
  assert.deepEqual(Object.keys(view.body.event).sort(), ['closesAt', 'naziv', 'theme']);
  assert.deepEqual(view.body.organization, { naziv: 'Org A', slug: 'org-a' });
  assert.equal((await h.api('GET', `/public/manage/${a.qrToken}`)).status, 404);

  const cancel = await h.api('POST', `/public/manage/${a.manageToken}/cancel`);
  assert.equal(cancel.status, 200);
  assert.equal(cancel.body.team.status, 'cancelled');
  assert.equal(cancel.body.canCancel, false);
  // Mjesto je dobio prvi s liste (C), brojač je ostao isti, D je sada prvi na listi.
  assert.equal((await Team.findById(c.id)).status, 'confirmed');
  assert.equal((await Team.findById(c.id)).waitlistSeq, null);
  assert.equal(await count(w.kosarka), 2);
  assert.equal((await h.api('GET', `/public/manage/${d.manageToken}`)).body.team.waitlistPosition, 1);
  assert.equal(await EmailJob.countDocuments({ type: 'promoted', to: 'c@x.hr' }), 1);

  // Ponovljeno odustajanje je uspješno i ništa ne mijenja.
  const again = await h.api('POST', `/public/manage/${a.manageToken}/cancel`);
  assert.equal(again.status, 200);
  assert.equal(again.body.team.status, 'cancelled');
  assert.equal(await count(w.kosarka), 2);
  assert.equal((await Team.findById(d.id)).status, 'waitlist');
  assert.equal(await EmailJob.countDocuments({ type: 'promoted' }), 1);

  // Stornirana prijava se ne briše i oslobađa naziv i kontakt.
  const raw = await Team.collection.findOne({ nazivTima: a.nazivTima });
  assert.equal(raw.status, 'cancelled');
  assert.ok(raw.cancelledAt);
  assert.equal('nazivKey' in raw, false);
  assert.equal((await post(h.signupBody(w.kosarka, { nazivTima: a.nazivTima, odgovornaOsoba: a.odgovornaOsoba, email: 'a@x.hr' }))).status, 201);
});

test('odustajanje: tim s liste ne oslobađa mjesto; zadnji potvrđeni bez liste čekanja oslobađa', async () => {
  const a = await h.signup('org-a', w.tenis);
  await h.signup('org-a', w.tenis);
  const c = await h.signup('org-a', w.tenis);
  assert.equal((await h.api('POST', `/public/manage/${c.manageToken}/cancel`)).status, 200);
  assert.equal(await count(w.tenis), 2);
  assert.equal((await h.api('POST', `/public/manage/${a.manageToken}/cancel`)).status, 200);
  assert.equal(await count(w.tenis), 1);
  assert.equal((await h.signup('org-a', w.tenis)).status, 'confirmed');
});

test('odustajanje: tim koji je označen kao pristigao dobiva 409; nepoznat token 404; ograničenje 20/min', async () => {
  const a = await h.signup('org-a', w.kosarka);
  await Team.updateOne({ _id: a.id }, { checkedInAt: new Date() });
  assert.equal((await h.api('GET', `/public/manage/${a.manageToken}`)).body.canCancel, false);
  const res = await h.api('POST', `/public/manage/${a.manageToken}/cancel`);
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'conflict');
  assert.equal((await Team.findById(a.id)).status, 'confirmed');
  assert.equal((await h.api('POST', '/public/manage/nepoznat-token-1234567890/cancel')).status, 404);

  config.rateLimit.enabled = true;
  for (let i = 0; i < 20; i += 1) assert.equal((await h.api('POST', '/public/manage/nepoznat-token-1234567890/cancel')).status, 404);
  const blocked = await h.api('POST', '/public/manage/nepoznat-token-1234567890/cancel');
  assert.equal(blocked.status, 429);
  assert.ok(blocked.headers.get('retry-after'));
});

test('20 paralelnih odustajanja istog tima: mjesto se predaje točno jednom', async () => {
  const a = await h.signup('org-a', w.kosarka);
  await h.signup('org-a', w.kosarka);
  const waiting = [];
  for (let i = 0; i < 3; i += 1) waiting.push(await h.signup('org-a', w.kosarka));
  const results = await Promise.all(Array.from({ length: 20 }, () => h.api('POST', `/public/manage/${a.manageToken}/cancel`)));
  assert.ok(results.every((r) => r.status === 200 && r.body.team.status === 'cancelled'));
  assert.equal(await count(w.kosarka), 2);
  assert.equal(await Team.countDocuments({ sport: w.kosarka._id, status: 'confirmed' }), 2);
  assert.equal(await Team.countDocuments({ sport: w.kosarka._id, status: 'waitlist' }), 2);
  assert.equal((await Team.findById(waiting[0].id)).status, 'confirmed');
});

test('stari, nemigrirani timovi (bez polja event) se ne vraćaju preko tokena', async () => {
  await Team.collection.insertOne({ dan: 'Dan 1', sport: 'Košarka', nazivTima: 'Stari', qrToken: 'stari-qr-token-123456', manageToken: 'stari-manage-token-1234567890' });
  assert.equal((await h.api('GET', '/public/teams/stari-qr-token-123456')).status, 404);
  assert.equal((await h.api('GET', '/public/manage/stari-manage-token-1234567890')).status, 404);
  assert.equal((await h.api('POST', '/public/manage/stari-manage-token-1234567890/cancel')).status, 404);
});

// ---------- Idempotentna prijava (requestId) ----------

const UUID = () => require('node:crypto').randomUUID();

test('requestId: ponovljen zahtjev vraća isti tim (200) s manageToken, bez drugog mjesta, tima i email posla', async () => {
  await Event.updateOne({ _id: w.event._id }, { 'features.email': true });
  require('../lib/publicCache').invalidate();
  const requestId = UUID();
  const body = h.signupBody(w.kosarka, { email: 'tim@primjer.hr', requestId });
  const first = await post(body);
  assert.equal(first.status, 201);
  for (let i = 0; i < 3; i += 1) {
    const again = await post(body);
    assert.equal(again.status, 200);
    assert.deepEqual(again.body, first.body);
    assert.equal(again.body.team.manageToken, first.body.team.manageToken);
  }
  // Veliko slovo u UUID-u je isti ključ.
  assert.equal((await post({ ...body, requestId: requestId.toUpperCase() })).body.team.id, first.body.team.id);
  assert.equal(await Team.countDocuments(), 1);
  assert.equal(await count(w.kosarka), 1);
  assert.equal(await EmailJob.countDocuments(), 1);
  assert.equal('requestId' in first.body.team, false);
  // Ključ se ne vidi ni kroz admin API.
  const admin = await h.api('GET', `/admin/teams/${first.body.team.id}`, { token: w.orgadmin.token });
  assert.equal(admin.text.includes(requestId), false);
});

test('requestId: odgovor se vraća i kad su prijave u međuvremenu zatvorene ili je sport popunjen', async () => {
  const body = h.signupBody(w.kosarka, { requestId: UUID() });
  const first = await post(body);
  assert.equal(first.status, 201);
  await Event.updateOne({ _id: w.event._id }, { closesAt: new Date(Date.now() - 1000) });
  require('../lib/publicCache').invalidate();
  const again = await post(body);
  assert.equal(again.status, 200);
  assert.equal(again.body.team.manageToken, first.body.team.manageToken);
  // Novi tim bez requestId-a je i dalje odbijen.
  assert.equal((await post(h.signupBody(w.kosarka))).status, 403);
});

test('requestId: pogođen naziv tima bez requestId-a ne otkriva manageToken', async () => {
  const first = await post(h.signupBody(w.kosarka, { requestId: UUID() }));
  const body = h.signupBody(w.kosarka, { nazivTima: first.body.team.nazivTima, odgovornaOsoba: first.body.team.odgovornaOsoba });
  const guess = await post(body);
  assert.equal(guess.status, 409);
  assert.equal(guess.text.includes(first.body.team.manageToken), false);
  // Ni s drugim requestId-om se ne dobiva tuđi tim.
  const other = await post({ ...body, requestId: UUID() });
  assert.equal(other.status, 409);
  assert.equal(other.text.includes(first.body.team.manageToken), false);
  assert.equal(await Team.countDocuments(), 1);
});

test('requestId: 50 istovremenih identičnih zahtjeva stvara jedan tim, jedno mjesto i jedan email posao', async () => {
  await Event.updateOne({ _id: w.event._id }, { 'features.email': true });
  require('../lib/publicCache').invalidate();
  const body = h.signupBody(w.kosarka, { email: 'tim@primjer.hr', requestId: UUID() });
  const results = await Promise.all(Array.from({ length: 50 }, () => post(body)));
  assert.deepEqual([...new Set(results.map((r) => r.status))].sort(), [200, 201]);
  assert.equal(results.filter((r) => r.status === 201).length, 1);
  assert.equal(new Set(results.map((r) => r.body.team.id)).size, 1);
  assert.equal(new Set(results.map((r) => r.body.team.manageToken)).size, 1);
  assert.equal(new Set(results.map((r) => r.body.team.qrToken)).size, 1);
  assert.equal(await Team.countDocuments(), 1);
  assert.equal(await count(w.kosarka), 1);
  assert.equal(await EmailJob.countDocuments(), 1);
});

test('requestId: istovremeni identični zahtjevi na punom sportu (lista čekanja) ne troše brojač ni redni broj više puta', async () => {
  await h.signup('org-a', w.kosarka);
  await h.signup('org-a', w.kosarka);
  const body = h.signupBody(w.kosarka, { requestId: UUID() });
  const results = await Promise.all(Array.from({ length: 30 }, () => post(body)));
  assert.equal(results.filter((r) => r.status === 201).length, 1);
  assert.ok(results.every((r) => r.body.team.status === 'waitlist' && r.body.team.id === results[0].body.team.id));
  assert.equal(await Team.countDocuments({ status: 'waitlist' }), 1);
  assert.equal(await count(w.kosarka), 2);
});

test('requestId: isti ključ na drugom sportu ili u drugoj organizaciji je 400 validation', async () => {
  const requestId = UUID();
  assert.equal((await post(h.signupBody(w.kosarka, { requestId }))).status, 201);
  const other = await post(h.signupBody(w.tenis, { requestId }));
  assert.equal(other.status, 400);
  assert.equal(other.body.error.code, 'validation');
  assert.ok(other.body.error.fields.requestId);
  const foreign = await post(h.signupBody(w.sportB, { requestId }), 'org-b');
  assert.equal(foreign.status, 400);
  assert.equal(await Team.countDocuments(), 1);
  assert.equal(await count(w.tenis), 0);
});

test('requestId: neispravne vrijednosti se odbijaju', async () => {
  const bad = ['', 'abc', '123', UUID() + 'x', ` ${UUID()}`, 'g'.repeat(8) + UUID().slice(8), 5, true, null, ['a'], { $ne: null }, UUID().replace(/-/g, '')];
  for (const requestId of bad) {
    const res = await post({ ...h.signupBody(w.kosarka), requestId });
    assert.equal(res.status, 400, JSON.stringify(requestId));
    assert.equal(res.body.error.code, 'validation');
    assert.ok(res.body.error.fields.requestId, JSON.stringify(requestId));
  }
  assert.equal(await Team.countDocuments(), 0);
  assert.equal(await count(w.kosarka), 0);
  // Bez requestId-a prijava radi kao prije.
  assert.equal((await post(h.signupBody(w.kosarka))).status, 201);
});

test('requestId: zahtjev koji padne na validaciji ili duplikatu ne zauzima ključ', async () => {
  const requestId = UUID();
  const first = h.signupBody(w.kosarka);
  assert.equal((await post(first)).status, 201);
  // Isti naziv (409), pa ista prijava ponovljena s istim ključem: i dalje 409, ključ nije potrošen.
  const dup = { ...h.signupBody(w.kosarka), nazivTima: first.nazivTima, requestId };
  assert.equal((await post(dup)).status, 409);
  assert.equal((await post(dup)).status, 409);
  assert.equal(await Team.countDocuments({ requestId }), 0);
  const fixed = await post({ ...dup, nazivTima: 'Drugi naziv' });
  assert.equal(fixed.status, 201);
  assert.equal(await count(w.kosarka), 2);
});

test('dokaz prijave: event.features.checkIn prati postavku eventa', async () => {
  const team = await h.signup('org-a', w.kosarka);
  assert.equal((await h.api('GET', `/public/teams/${team.qrToken}`)).body.team.event.features.checkIn, true);
  await Event.updateOne({ _id: w.event._id }, { 'features.checkIn': false });
  const off = await h.api('GET', `/public/teams/${team.qrToken}`);
  assert.deepEqual(off.body.team.event.features, { checkIn: false });
  await Event.updateOne({ _id: w.event._id }, { $unset: { features: 1 } });
  assert.equal((await h.api('GET', `/public/teams/${team.qrToken}`)).body.team.event.features.checkIn, false);
});
