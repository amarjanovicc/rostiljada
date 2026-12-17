// Podesive vrijednosti (vidi docs/API.md, 3.5). Objekt je promjenjiv da ga testovi mogu prilagoditi.
const num = (value, fallback) => {
  const n = Number(value);
  return value !== undefined && value !== '' && Number.isFinite(n) && n >= 0 ? n : fallback;
};

module.exports = {
  rateLimit: {
    enabled: process.env.RATE_LIMIT_DISABLED !== '1',
    windowMs: 60 * 1000,
    // Gornja granica broja ključeva u memoriji (val različitih IP adresa ne smije rasti bez kraja).
    maxKeys: 100000,
    // Najveći broj zahtjeva u prozoru.
    signup: num(process.env.RATE_LIMIT_SIGNUP, 10),
    login: num(process.env.RATE_LIMIT_LOGIN, 5),
    cancel: num(process.env.RATE_LIMIT_CANCEL, 20),
  },
  publicCacheTtlMs: 2000,
  jwtTtl: '8h',
  bcryptRounds: 10,
  email: {
    intervalMs: 3000,
    ratePerSecond: num(process.env.EMAIL_RATE_PER_SECOND, 2) || 2,
    maxAttempts: 5,
    baseDelayMs: 30 * 1000,
  },
};
