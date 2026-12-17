require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const helmet = require('helmet');
const { ApiError, E } = require('../lib/errors');

const app = express();

app.disable('x-powered-by');
// Odgovori se ne keširaju (serverTime i popunjenost se stalno mijenjaju), pa ETag samo troši CPU.
app.set('etag', false);
// Iza reverse proxyja: TRUST_PROXY=1 da req.ip (ograničenje zahtjeva) bude adresa klijenta, ne proxyja.
if (process.env.TRUST_PROXY) {
  const hops = Number(process.env.TRUST_PROXY);
  app.set('trust proxy', Number.isInteger(hops) ? hops : process.env.TRUST_PROXY === 'true');
}
// Query string se ne parsira u ugniježđene objekte (?a[$ne]=x ostaje običan ključ, vidi provjeru niže).
app.set('query parser', 'simple');
// Sigurnosna zaglavlja. API vraća samo JSON i CSV, pa je CSP najstroži mogući.
app.use(
  helmet({
    contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    referrerPolicy: { policy: 'no-referrer' },
  })
);
app.use(express.json({ limit: '50kb' }));

const DEFAULT_ORIGINS = ['http://localhost:5173'];
const allowedOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);
const origins = allowedOrigins.length ? allowedOrigins : DEFAULT_ORIGINS;

app.use(
  cors({
    // Nedozvoljeni origin ne dobiva CORS zaglavlja (preglednik blokira), bez bacanja greške.
    origin: (origin, callback) => callback(null, !origin || origins.includes(origin)),
    // Bez ovoga preglednik s drugog origina ne vidi Retry-After (429) ni ime datoteke exporta.
    exposedHeaders: ['Retry-After', 'Content-Disposition'],
  })
);

app.get('/api/health', (req, res) => {
  const db = mongoose.connection.readyState === 1 ? 'up' : 'down';
  res.status(db === 'up' ? 200 : 503).json({ status: db === 'up' ? 'ok' : 'degraded', db, time: new Date().toISOString() });
});

app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  // Pokušaj ubacivanja operatora kroz query (?status[$ne]=x, ?$where=...) se odbija, ne ignorira.
  const bad = Object.keys(req.query).find((key) => key.includes('[') || key.includes('$') || typeof req.query[key] !== 'string');
  if (bad !== undefined) return next(E.validation({ [bad.split('[')[0] || bad]: 'Neispravna vrijednost' }));
  next();
});
app.use('/api/auth', require('../routes/auth'));
app.use('/api/public', require('../routes/public'));
app.use('/api/admin', require('../routes/admin'));

app.use('/api', (req, res) => {
  res.status(404).json({ error: { code: 'not_found', message: 'Nepostojeća ruta' } });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') {
    return res.status(400).json({ error: { code: 'bad_request', message: 'Neispravno tijelo zahtjeva' } });
  }
  if (err instanceof ApiError) return res.status(err.status).json(err.toJSON());
  // Ostale greške parsiranja zahtjeva (npr. neispravan URL ili kodiranje) su greška klijenta.
  if (err.status >= 400 && err.status < 500 && err.expose) {
    return res.status(400).json({ error: { code: 'bad_request', message: 'Neispravan zahtjev' } });
  }
  if (res.headersSent) return res.destroy();
  console.error(err);
  res.status(500).json({ error: { code: 'internal', message: 'Greška na serveru' } });
});

module.exports = app;
