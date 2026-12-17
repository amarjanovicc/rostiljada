// Greške koje se smiju prikazati korisniku (oblik: docs/API.md, "Oblik greške").
class ApiError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra || null;
  }

  toJSON() {
    return { error: { code: this.code, message: this.message, ...(this.extra || {}) } };
  }
}

const E = {
  validation: (fields, message = 'Provjerite unesena polja') => new ApiError(400, 'validation', message, { fields }),
  unauthenticated: () => new ApiError(401, 'unauthenticated', 'Prijavite se ponovno'),
  invalidCredentials: (message = 'Pogrešno korisničko ime ili lozinka') => new ApiError(401, 'invalid_credentials', message),
  forbidden: (message = 'Nemate pravo na ovu radnju') => new ApiError(403, 'forbidden', message),
  notOpen: (opensAt) => new ApiError(403, 'not_open', 'Prijave još nisu otvorene', { opensAt }),
  closed: (message = 'Prijave su zatvorene') => new ApiError(403, 'closed', message),
  featureDisabled: (message = 'Ova funkcija nije uključena za event') => new ApiError(403, 'feature_disabled', message),
  notFound: (message = 'Traženi zapis ne postoji') => new ApiError(404, 'not_found', message),
  sportFull: () => new ApiError(409, 'sport_full', 'Sport je popunjen'),
  duplicateTeam: () => new ApiError(409, 'duplicate_team', 'Tim s tim nazivom već je prijavljen na ovaj sport'),
  duplicateContact: () => new ApiError(409, 'duplicate_contact', 'Ovaj kontakt već ima prijavu na ovaj sport'),
  // `extra` (npr. { reason: 'waitlist' }) ulazi u objekt greške uz code i message.
  conflict: (message, extra) => new ApiError(409, 'conflict', message, extra),
  rateLimited: () => new ApiError(429, 'rate_limited', 'Previše zahtjeva, pokušajte ponovno malo kasnije'),
};

const MESSAGES = {
  required: 'Obavezno polje',
  maxlength: 'Predugačka vrijednost',
  minlength: 'Prekratka vrijednost',
  min: 'Premala vrijednost',
  max: 'Prevelika vrijednost',
};

/** Mongoose ValidationError -> 400 validation, bez internih poruka. */
function fromMongoose(err) {
  if (!err || err.name !== 'ValidationError' || !err.errors) return null;
  const fields = {};
  for (const [path, e] of Object.entries(err.errors)) fields[path] = MESSAGES[e.kind] || 'Neispravna vrijednost';
  return E.validation(fields);
}

const isDuplicateKey = (err) => Boolean(err) && err.code === 11000;

module.exports = { ApiError, E, fromMongoose, isDuplicateKey };
