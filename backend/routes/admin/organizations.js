const express = require('express');
const { Organization, Event, User } = require('../../models');
const { E, fromMongoose, isDuplicateKey } = require('../../lib/errors');
const { Check, RESERVED_SLUGS } = require('../../lib/validate');
const { organizationResource } = require('../../lib/serialize');
const { isSuper, getOrganization } = require('../../lib/scope');
const publicCache = require('../../lib/publicCache');
const { allow } = require('../../middleware/authenticate');

const router = express.Router();

function readSlug(check, required) {
  const slug = check.slug('slug', { required });
  if (slug && RESERVED_SLUGS.has(slug)) check.fail('slug', 'Ovaj slug je rezerviran');
  return slug;
}

async function save(org) {
  try {
    await org.save();
  } catch (err) {
    if (isDuplicateKey(err)) throw E.conflict('Slug je već zauzet');
    throw fromMongoose(err) || err;
  }
  publicCache.invalidate();
  return org;
}

router.get('/organizations', allow('superadmin'), async (req, res) => {
  const items = await Organization.find().sort({ naziv: 1 }).lean();
  res.json({ items: items.map(organizationResource) });
});

router.post('/organizations', allow('superadmin'), async (req, res) => {
  const check = new Check(req.body);
  const naziv = check.text('naziv', { required: true, max: 120 });
  const slug = readSlug(check, true);
  check.done();
  const org = await save(new Organization({ naziv, slug }));
  res.status(201).json(organizationResource(org));
});

router.get('/organizations/:id', allow('superadmin', 'orgadmin'), async (req, res) => {
  res.json(organizationResource(await getOrganization(req.user, req.params.id)));
});

router.patch('/organizations/:id', allow('superadmin', 'orgadmin'), async (req, res) => {
  const org = await getOrganization(req.user, req.params.id);
  const check = new Check(req.body);
  const naziv = check.text('naziv', { min: 1, max: 120 });
  // Orgadmin smije mijenjati samo naziv; poslani slug se ignorira.
  const slug = isSuper(req.user) ? readSlug(check, false) : undefined;
  check.done();
  if (naziv !== undefined) org.naziv = naziv;
  if (slug !== undefined) org.slug = slug;
  res.json(organizationResource(await save(org)));
});

router.delete('/organizations/:id', allow('superadmin'), async (req, res) => {
  const org = await getOrganization(req.user, req.params.id);
  const [events, users] = await Promise.all([Event.exists({ organization: org._id }), User.exists({ organization: org._id })]);
  if (events || users) throw E.conflict('Organizacija ima evente ili korisnike i ne može se obrisati');
  await org.deleteOne();
  publicCache.invalidate();
  res.status(204).end();
});

module.exports = router;
