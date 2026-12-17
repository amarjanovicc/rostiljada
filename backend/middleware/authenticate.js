const jwt = require('jsonwebtoken');
const config = require('../config');
const { User } = require('../models');
const { E } = require('../lib/errors');
const { isId } = require('../lib/validate');

function signToken(user) {
  return jwt.sign(
    { sub: String(user._id), role: user.role, org: user.organization ? String(user.organization) : null, v: user.tokenVersion || 0 },
    process.env.JWT_SECRET,
    { algorithm: 'HS256', expiresIn: config.jwtTtl }
  );
}

/** Provjerava token i kod svakog zahtjeva učitava korisnika iz baze (deaktiviran račun odmah gubi pristup). */
async function authenticate(req, res, next) {
  const header = req.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) throw E.unauthenticated();
  let payload;
  try {
    payload = jwt.verify(header.slice(7).trim(), process.env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    throw E.unauthenticated();
  }
  if (!payload || !isId(payload.sub)) throw E.unauthenticated();
  const user = await User.findById(payload.sub).lean();
  if (!user || user.aktivan === false) throw E.unauthenticated();
  // Token izdan prije zadnje promjene lozinke više ne vrijedi.
  if ((payload.v || 0) !== (user.tokenVersion || 0)) throw E.unauthenticated();
  req.user = user;
  next();
}

/** Propušta samo navedene uloge; ostale dobivaju 403 forbidden. */
const allow = (...roles) => (req, res, next) => {
  if (!roles.includes(req.user.role)) throw E.forbidden();
  next();
};

module.exports = { authenticate, allow, signToken };
