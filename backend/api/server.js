require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');

const app = express();

app.disable('x-powered-by');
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
  })
);

app.get('/api/health', (req, res) => {
  const db = mongoose.connection.readyState === 1 ? 'up' : 'down';
  res.status(db === 'up' ? 200 : 503).json({ status: db === 'up' ? 'ok' : 'degraded', db, time: new Date().toISOString() });
});

// Rute faze 2 (vidi docs/API.md) montiraju se ovdje, prije 404 handlera.

app.use('/api', (req, res) => {
  res.status(404).json({ error: { code: 'not_found', message: 'Nepostojeća ruta' } });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') {
    return res.status(400).json({ error: { code: 'bad_request', message: 'Neispravno tijelo zahtjeva' } });
  }
  console.error(err);
  res.status(500).json({ error: { code: 'internal', message: 'Greška na serveru' } });
});

module.exports = app;
