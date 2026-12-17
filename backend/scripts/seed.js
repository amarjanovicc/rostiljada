/**
 * Demo podaci za lokalni razvoj: organizacija `demo` s aktivnim eventom, dva dana,
 * nekoliko sportova i po jedan korisnik svake uloge. Ne pokreće se u produkciji.
 *
 *   npm run seed
 */
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { Organization, User, Event, Day, Sport, Team, EmailJob } = require('../models');

const HOUR = 60 * 60 * 1000;

async function seed({ env = process.env, log = console.log } = {}) {
  for (const model of [Organization, User, Event, Day, Sport, Team, EmailJob]) await model.createIndexes();

  if (await Organization.findOne({ slug: 'demo' })) {
    log('Organizacija "demo" već postoji, seed je preskočen.');
    return { created: false };
  }

  const org = await Organization.create({ naziv: 'Demo organizacija', slug: 'demo' });
  const now = Date.now();
  const event = await Event.create({
    organization: org._id,
    naziv: 'Demo turnir',
    slug: 'demo-turnir',
    status: 'active',
    opensAt: new Date(now - HOUR),
    closesAt: new Date(now + 30 * 24 * HOUR),
    texts: { naslov: 'Demo turnir', podnaslov: 'Prijavi svoj tim!', intro: 'Prijava na aktivnosti', footer: 'Demo organizacija' },
    features: { waitlist: true, checkIn: true, email: false },
  });

  const [dan1, dan2] = await Day.create([
    { event: event._id, naziv: 'Dan 1', redoslijed: 0, datum: new Date(now + 7 * 24 * HOUR), theme: { bg: '#e6f7ff', labelColor: '#0077b6', buttonBg: '#0077b6', buttonText: '#ffffff', buttonBorder: '#48cae4', stepCompleted: '#90e0ef', stepCurrent: '#0077b6', stepUpcoming: '#cfeeff', stepTextColor: '#ffffff', cardBg: '#ffffff', bgOverlay: '#ffffff' } },
    { event: event._id, naziv: 'Dan 2', redoslijed: 1, datum: new Date(now + 8 * 24 * HOUR), theme: { bg: '#f3f0fa', labelColor: '#7b2cbf', buttonBg: '#7b2cbf', buttonText: '#ffffff', buttonBorder: '#c19ee0', stepCompleted: '#cdb4db', stepCurrent: '#7b2cbf', stepUpcoming: '#e9d8fd', stepTextColor: '#ffffff', cardBg: '#ffffff', bgOverlay: '#ffffff' } },
  ]);

  const sports = await Sport.create([
    { event: event._id, day: dan1._id, naziv: 'Košarka', voditelj: 'Demo Voditelj', vrijeme: '15:00-17:00h', lokacija: 'Igralište', opis: '3 na 3.', minClanovi: 3, maxClanovi: 4, maxTimovi: 12, redoslijed: 0 },
    { event: event._id, day: dan1._id, naziv: 'Stolni tenis', vrijeme: '17:00h', lokacija: 'Dvorište', opis: '1 na 1, eliminacije.', minClanovi: 1, maxClanovi: 1, maxTimovi: 2, redoslijed: 1 },
    { event: event._id, day: dan2._id, naziv: 'Odbojka', vrijeme: '12:00h', lokacija: 'Pijesak', minClanovi: 4, maxClanovi: 6, maxTimovi: 8, redoslijed: 0 },
  ]);

  const password = env.SEED_PASSWORD || 'demo1234';
  const passwordHash = await bcrypt.hash(password, 10);
  const superUsername = (env.ADMIN_USERNAME || 'admin').trim().toLowerCase();
  if (!(await User.findOne({ username: superUsername }))) {
    await User.create({
      username: superUsername,
      passwordHash: env.ADMIN_PASSWORD ? await bcrypt.hash(env.ADMIN_PASSWORD, 10) : passwordHash,
      role: 'superadmin',
    });
  }
  await User.create([
    { username: 'demo-admin', passwordHash, role: 'orgadmin', organization: org._id },
    { username: 'demo-voditelj', passwordHash, role: 'voditelj', organization: org._id, sports: [sports[0]._id] },
  ]);

  log(`Kreirano: organizacija "demo", event "${event.naziv}", 2 dana, ${sports.length} sporta.`);
  log(`Korisnici: ${superUsername} (superadmin), demo-admin (orgadmin), demo-voditelj (voditelj za Košarku).`);
  log(env.SEED_PASSWORD ? 'Lozinka demo korisnika: iz SEED_PASSWORD.' : 'Lozinka demo korisnika: demo1234');
  return { created: true, org, event, sports };
}

async function main() {
  require('dotenv').config();
  if (process.env.NODE_ENV === 'production') {
    console.error('Seed se ne pokreće u produkciji.');
    process.exit(1);
  }
  if (!process.env.MONGO_URI) {
    console.error('MONGO_URI nije postavljen.');
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGO_URI);
  try {
    await seed();
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Seed nije uspio:', err);
    process.exit(1);
  });
}

module.exports = { seed };
