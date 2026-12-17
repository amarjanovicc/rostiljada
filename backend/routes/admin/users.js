const express = require('express');
const bcrypt = require('bcryptjs');
const config = require('../../config');
const { User, Organization, Sport, Event } = require('../../models');
const { ROLES } = require('../../models/User');
const { E, fromMongoose, isDuplicateKey } = require('../../lib/errors');
const { Check, isId, queryString } = require('../../lib/validate');
const { userResource } = require('../../lib/serialize');
const { isSuper, inOrg } = require('../../lib/scope');
const { allow } = require('../../middleware/authenticate');

const router = express.Router();
router.use('/users', allow('superadmin', 'orgadmin'));

async function resources(users) {
  const orgIds = [...new Set(users.filter((u) => u.organization).map((u) => String(u.organization)))];
  const orgs = await Organization.find({ _id: { $in: orgIds } }).lean();
  const byId = new Map(orgs.map((o) => [String(o._id), o]));
  return users.map((u) => userResource(u, u.organization ? byId.get(String(u.organization)) : null));
}

/** Korisnik u dosegu: orgadmin vidi samo svoju organizaciju (superadmin mu je 404). */
async function getUser(actor, id) {
  if (!isId(id)) throw E.notFound();
  const user = await User.findById(id);
  if (!user) throw E.notFound();
  if (!isSuper(actor) && (user.role === 'superadmin' || !inOrg(actor, user.organization))) throw E.notFound();
  return user;
}

/** Sportovi moraju pripadati organizaciji korisnika. Vraća popis ID-eva ili upisuje grešku. */
async function checkSports(check, ids, organizationId) {
  if (!ids || !ids.length) return ids || [];
  const sports = await Sport.find({ _id: { $in: ids } }).select('event').lean();
  const events = await Event.find({ _id: { $in: sports.map((s) => s.event) }, organization: organizationId }).select('_id').lean();
  const ok = new Set(events.map((e) => String(e._id)));
  if (sports.length !== ids.length || !sports.every((s) => ok.has(String(s.event)))) {
    check.fail('sports', 'Sportovi moraju pripadati organizaciji korisnika');
  }
  return ids;
}

async function save(user) {
  try {
    await user.save();
  } catch (err) {
    if (isDuplicateKey(err)) throw E.conflict('Korisničko ime je već zauzeto');
    throw fromMongoose(err) || err;
  }
  return user;
}

router.get('/users', async (req, res) => {
  const filter = {};
  if (!isSuper(req.user)) filter.organization = req.user.organization;
  else {
    const organizationId = queryString(req.query, 'organizationId');
    if (organizationId !== undefined) {
      if (!isId(organizationId)) throw E.validation({ organizationId: 'Neispravan ID' });
      filter.organization = organizationId;
    }
  }
  const users = await User.find(filter).sort({ username: 1 }).lean();
  res.json({ items: await resources(users) });
});

router.post('/users', async (req, res) => {
  const check = new Check(req.body);
  const username = check.text('username', { required: true, min: 3, max: 120 });
  const password = check.password('password', { min: 8 });
  const role = check.oneOf('role', ROLES, { required: true });
  const sports = check.ids('sports');
  const organizationId = check.id('organizationId');
  check.done();

  let organization = null;
  if (!isSuper(req.user)) {
    if (role === 'superadmin') throw E.forbidden('Ne možete dodijeliti ovu ulogu');
    organization = req.user.organization;
  } else if (role !== 'superadmin') {
    if (!organizationId) check.fail('organizationId', 'Obavezno polje');
    else if (!(await Organization.exists({ _id: organizationId }))) check.fail('organizationId', 'Organizacija ne postoji');
    organization = organizationId;
  }
  check.done();
  const userSports = role === 'voditelj' ? await checkSports(check, sports, organization) : [];
  check.done();

  const user = await save(
    new User({
      username: username.toLowerCase(),
      passwordHash: await bcrypt.hash(password, config.bcryptRounds),
      role,
      organization,
      sports: userSports,
    })
  );
  res.status(201).json((await resources([user]))[0]);
});

router.patch('/users/:id', async (req, res) => {
  const user = await getUser(req.user, req.params.id);
  const self = String(user._id) === String(req.user._id);
  const check = new Check(req.body);
  const role = check.oneOf('role', ROLES);
  const sports = check.ids('sports');
  const aktivan = check.bool('aktivan');
  const password = check.password('password', { min: 8, required: false });
  check.done();

  if (role !== undefined && role !== user.role) {
    if (self) throw E.forbidden('Ne možete sami sebi promijeniti ulogu');
    if (!isSuper(req.user) && role === 'superadmin') throw E.forbidden('Ne možete dodijeliti ovu ulogu');
    if (user.role === 'superadmin') check.fail('role', 'Superadmin nema organizaciju pa mu se uloga ne može promijeniti');
    check.done();
    user.role = role;
    if (role === 'superadmin') user.organization = null;
  }
  if (aktivan !== undefined && aktivan !== user.aktivan) {
    if (self) throw E.forbidden('Ne možete sami sebi deaktivirati račun');
    user.aktivan = aktivan;
  }
  if (user.role !== 'voditelj') user.sports = [];
  else if (sports !== undefined) user.sports = await checkSports(check, sports, user.organization);
  check.done();
  if (password !== undefined) {
    user.passwordHash = await bcrypt.hash(password, config.bcryptRounds);
    user.tokenVersion = (user.tokenVersion || 0) + 1;
  }

  await save(user);
  res.json((await resources([user]))[0]);
});

router.delete('/users/:id', async (req, res) => {
  const user = await getUser(req.user, req.params.id);
  if (String(user._id) === String(req.user._id)) throw E.forbidden('Ne možete obrisati vlastiti račun');
  await user.deleteOne();
  res.status(204).end();
});

module.exports = router;
