const express = require('express');
const bcrypt = require('bcryptjs');
const config = require('../config');
const { User, Organization } = require('../models');
const { E } = require('../lib/errors');
const { Check } = require('../lib/validate');
const { enforce, clientIp } = require('../lib/rateLimit');
const { sessionUser } = require('../lib/serialize');
const { authenticate, signToken } = require('../middleware/authenticate');

const router = express.Router();

// Usporedba s lažnim hashom kad korisnik ne postoji, da trajanje odgovora ne otkriva postoji li račun.
const DUMMY_HASH = bcrypt.hashSync('nepostojeci-korisnik', config.bcryptRounds);

async function withOrg(user) {
  const org = user.organization ? await Organization.findById(user.organization).lean() : null;
  return sessionUser(user, org);
}

router.post('/login', async (req, res) => {
  const check = new Check(req.body);
  const rawUsername = check.text('username', { required: true, max: 120 });
  const password = check.password('password');
  check.done();
  const username = rawUsername.toLowerCase();

  // 5/min po IP adresi i korisničkom imenu, uz grublju granicu po samoj IP adresi (bcrypt je skup).
  enforce(res, `login-ip:${clientIp(req)}`, config.rateLimit.login * 4);
  enforce(res, `login:${clientIp(req)}:${username}`, config.rateLimit.login);

  const user = await User.findOne({ username }).select('+passwordHash').lean();
  const ok = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_HASH);
  if (!user || !ok || user.aktivan === false) throw E.invalidCredentials();

  res.json({ token: signToken(user), user: await withOrg(user) });
});

router.get('/me', authenticate, async (req, res) => {
  res.json({ user: await withOrg(req.user) });
});

router.post('/password', authenticate, async (req, res) => {
  const check = new Check(req.body);
  const currentPassword = check.password('currentPassword');
  const newPassword = check.password('newPassword', { min: 8 });
  check.done();

  const user = await User.findById(req.user._id).select('+passwordHash');
  if (!user || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
    throw E.invalidCredentials('Trenutna lozinka nije točna');
  }
  user.passwordHash = await bcrypt.hash(newPassword, config.bcryptRounds);
  // Svi dosadašnji tokeni (i ovaj) prestaju vrijediti: nakon promjene lozinke treba se ponovno prijaviti.
  user.tokenVersion = (user.tokenVersion || 0) + 1;
  await user.save();
  res.status(204).end();
});

module.exports = router;
