const config = require('../config');
const { E } = require('./errors');

// Ograničenje zahtjeva u memoriji procesa (fiksni prozor po ključu). Dovoljno za jedan Node proces.
const buckets = new Map();

function sweep(now = Date.now()) {
  for (const [key, bucket] of buckets) if (bucket.resetAt <= now) buckets.delete(key);
}

const timer = setInterval(sweep, 30 * 1000);
timer.unref();

/** Bilježi jedan zahtjev. Vraća 0 ako smije proći, inače broj sekundi do kraja prozora. */
function hit(key, limit, windowMs = config.rateLimit.windowMs, now = Date.now()) {
  let bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.delete(key);
    if (buckets.size >= config.rateLimit.maxKeys) {
      sweep(now);
      // I dalje puno (val različitih adresa unutar jednog prozora): izbacuju se najstariji ključevi.
      const excess = buckets.size - config.rateLimit.maxKeys + 1;
      if (excess > 0) {
        const drop = Math.max(excess, Math.ceil(config.rateLimit.maxKeys / 10));
        let i = 0;
        for (const old of buckets.keys()) {
          if (i >= drop) break;
          buckets.delete(old);
          i += 1;
        }
      }
    }
    bucket = { count: 0, resetAt: now + windowMs };
    buckets.set(key, bucket);
  }
  bucket.count += 1;
  return bucket.count > limit ? Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) : 0;
}

function enforce(res, key, limit) {
  if (!config.rateLimit.enabled) return;
  const retryAfter = hit(key, limit);
  if (retryAfter) {
    res.set('Retry-After', String(retryAfter));
    throw E.rateLimited();
  }
}

const clientIp = (req) => req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';

/** Middleware: `name` je ključ iz config.rateLimit (signup, cancel), ograničenje po IP adresi. */
function limitByIp(name) {
  return (req, res, next) => {
    enforce(res, `${name}:${clientIp(req)}`, config.rateLimit[name]);
    next();
  };
}

function reset() {
  buckets.clear();
}

module.exports = { hit, enforce, limitByIp, clientIp, reset, sweep, size: () => buckets.size };
