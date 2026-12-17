const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startDb, stopDb } = require('./helpers');
const app = require('../api/server');

let server;
let base;

before(async () => {
  await startDb();
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await stopDb();
});

test('GET /api/health odgovara kad je baza dostupna', async () => {
  const res = await fetch(`${base}/api/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'ok');
  assert.equal(body.db, 'up');
});

test('nepostojeća ruta vraća 404 u dogovorenom obliku greške', async () => {
  const res = await fetch(`${base}/api/nema-me`);
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error.code, 'not_found');
});

test('neispravan JSON vraća 400, a ne 500', async () => {
  const res = await fetch(`${base}/api/health`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{nije json' });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error.code, 'bad_request');
});

test('CORS: dozvoljeni origin dobiva zaglavlje, nedozvoljeni ne', async () => {
  const ok = await fetch(`${base}/api/health`, { headers: { origin: 'http://localhost:5173' } });
  assert.equal(ok.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  const no = await fetch(`${base}/api/health`, { headers: { origin: 'https://zlo.example' } });
  assert.equal(no.status, 200);
  assert.equal(no.headers.get('access-control-allow-origin'), null);
});
