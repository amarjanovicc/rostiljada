/**
 * Jednokratna migracija sa stare sheme (timovi s `dan` i `sport` kao tekstom, sportovi u
 * data/sportsData.js) na novu (Organization > Event > Day > Sport > Team).
 *
 *   npm run migrate -- --dry-run   # samo izvještaj, ništa se ne zapisuje
 *   npm run migrate                # stvarna migracija
 *
 * Idempotentna je: ponovno pokretanje ne mijenja već migrirane podatke.
 * Timove koje ne može upariti s danom i sportom ne dira, samo ih ispiše.
 */
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const sportsData = require('../data/sportsData');
const { Organization, User, Event, Day, Sport, Team, EmailJob } = require('../models');
const { nameKey, contactKey, randomToken } = require('../utils/normalize');

const ORG = { naziv: 'Studentski zbor FOI', slug: 'szfoi' };

const EVENT = {
  naziv: 'Studentska Roštiljada 2025',
  slug: 'rostiljada-2025',
  status: 'archived',
  texts: {
    naslov: 'Studentska Roštiljada 2025',
    podnaslov: '28. i 29.5. – Prijavi svoj tim!',
    intro: 'Prijava na aktivnosti',
    footer: 'Studentski zbor · FOI · Sva prava pridržana',
  },
  theme: {
    bg: '#ffffff', bgOverlay: '#ffffff', cardBg: '#ffffff', labelColor: '#d02241',
    buttonBg: '#d02241', buttonText: '#ffffff', buttonBorder: '#ec6c6d',
    stepCompleted: '#ec6c6d', stepCurrent: '#d02241', stepUpcoming: '#f5d6d7', stepTextColor: '#ffffff',
  },
  social: {
    instagram: 'https://www.instagram.com/sz_foi/?hl=en',
    facebook: 'https://www.facebook.com/SZborFOI/',
    youtube: 'https://www.youtube.com/@szfoi',
  },
  features: { waitlist: false, checkIn: false, email: false },
};

// Datumi i teme dana (iz nekadašnjeg frontend themes.js: dan1Theme, dan2Theme).
const DAYS = {
  'Dan 1': {
    datum: new Date('2025-05-28T00:00:00.000Z'),
    theme: {
      bg: '#e6f7ff', bgOverlay: '#ffffff', cardBg: '#ffffff', labelColor: '#0077b6',
      buttonBg: '#0077b6', buttonText: '#ffffff', buttonBorder: '#48cae4',
      stepCompleted: '#90e0ef', stepCurrent: '#0077b6', stepUpcoming: '#cfeeff', stepTextColor: '#ffffff',
    },
  },
  'Dan 2': {
    datum: new Date('2025-05-29T00:00:00.000Z'),
    theme: {
      bg: '#f3f0fa', bgOverlay: '#ffffff', cardBg: '#ffffff', labelColor: '#7b2cbf',
      buttonBg: '#7b2cbf', buttonText: '#ffffff', buttonBorder: '#c19ee0',
      stepCompleted: '#cdb4db', stepCurrent: '#7b2cbf', stepUpcoming: '#e9d8fd', stepTextColor: '#ffffff',
    },
  },
};

const own = (obj, key) => (Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined);

async function migrate({ dryRun = false, log = console.log, env = process.env } = {}) {
  const summary = {
    dryRun,
    created: { organizations: 0, events: 0, days: 0, sports: 0, users: 0 },
    teams: { found: 0, migrated: 0, withoutDuplicateGuard: [], unmatched: [] },
  };

  // dan -> sport -> izvorni nazivi, po normaliziranom ključu.
  const lookup = new Map();
  for (const [dayName, sports] of Object.entries(sportsData)) {
    const bySport = new Map(Object.keys(sports).map((sportName) => [nameKey(sportName), sportName]));
    lookup.set(nameKey(dayName), { dayName, bySport });
  }

  if (!dryRun) {
    // Indeksi moraju postojati prije upisa, inače zaštita od duplikata ne vrijedi.
    for (const model of [Organization, User, Event, Day, Sport, Team, EmailJob]) {
      await model.createIndexes();
    }
  }

  // --- Organizacija, event, dani, sportovi ---
  let org = await Organization.findOne({ slug: ORG.slug });
  if (!org) {
    summary.created.organizations++;
    if (!dryRun) org = await Organization.create(ORG);
  }

  let event = org ? await Event.findOne({ organization: org._id, slug: EVENT.slug }) : null;
  if (!event) {
    summary.created.events++;
    if (!dryRun) event = await Event.create({ ...EVENT, organization: org._id });
  }

  const sportIds = new Map(); // `${dayName}\n${sportName}` -> { day, sport }
  let dayOrder = 0;
  for (const [dayName, sports] of Object.entries(sportsData)) {
    let day = event ? await Day.findOne({ event: event._id, naziv: dayName }) : null;
    if (!day) {
      summary.created.days++;
      if (!dryRun) {
        day = await Day.create({ event: event._id, naziv: dayName, redoslijed: dayOrder, ...(own(DAYS, dayName) || {}) });
      }
    }
    dayOrder++;

    let sportOrder = 0;
    for (const [sportName, info] of Object.entries(sports)) {
      let sport = day ? await Sport.findOne({ day: day._id, naziv: sportName }) : null;
      if (!sport) {
        summary.created.sports++;
        if (!dryRun) {
          sport = await Sport.create({
            event: event._id,
            day: day._id,
            naziv: sportName,
            voditelj: info.voditelj,
            vrijeme: info.vrijeme,
            lokacija: info.lokacija,
            opis: info.opis,
            minClanovi: 1,
            maxClanovi: info.maxClanovi,
            maxTimovi: info.maxTimovi,
            redoslijed: sportOrder,
          });
        }
      }
      sportOrder++;
      if (day && sport) sportIds.set(`${dayName}\n${sportName}`, { day: day._id, sport: sport._id });
    }
  }

  // --- Glavni admin ---
  const username = (env.ADMIN_USERNAME || '').trim().toLowerCase();
  if (username && env.ADMIN_PASSWORD) {
    if (!(await User.findOne({ username }))) {
      summary.created.users++;
      if (!dryRun) {
        await User.create({ username, passwordHash: await bcrypt.hash(env.ADMIN_PASSWORD, 12), role: 'superadmin' });
      }
    }
  } else {
    log('ADMIN_USERNAME / ADMIN_PASSWORD nisu postavljeni: glavni admin nije kreiran.');
  }

  // --- Timovi u starom obliku: nemaju `event`, a `dan` i `sport` su tekst ---
  const teams = Team.collection;
  const legacy = await teams
    .find({ event: { $exists: false }, dan: { $type: 'string' }, sport: { $type: 'string' } })
    .sort({ _id: 1 })
    .toArray();
  summary.teams.found = legacy.length;

  // Već zauzeti ključevi po sportu (bitno ako je prethodno pokretanje prekinuto na pola).
  const usedKeys = new Map();
  const keysFor = async (sportId) => {
    const id = String(sportId);
    if (!usedKeys.has(id)) {
      const existing = sportId
        ? await teams.find({ sport: sportId }, { projection: { nazivKey: 1, kontaktKey: 1 } }).toArray()
        : [];
      usedKeys.set(id, {
        naziv: new Set(existing.map((t) => t.nazivKey).filter(Boolean)),
        kontakt: new Set(existing.map((t) => t.kontaktKey).filter(Boolean)),
      });
    }
    return usedKeys.get(id);
  };

  const touchedSports = new Set();
  for (const doc of legacy) {
    const dayEntry = lookup.get(nameKey(doc.dan));
    const sportName = dayEntry && dayEntry.bySport.get(nameKey(doc.sport));
    if (!sportName) {
      summary.teams.unmatched.push({ _id: String(doc._id), dan: doc.dan, sport: doc.sport, nazivTima: doc.nazivTima });
      continue;
    }

    const pairKey = `${dayEntry.dayName}\n${sportName}`;
    const ids = sportIds.get(pairKey); // u dry-runu na praznoj bazi još ne postoje
    const keys = await keysFor(ids ? ids.sport : pairKey);

    // Stare duple prijave ostaju sačuvane, ali bez ključa koji bi srušio jedinstveni indeks.
    const set = {};
    const nazivKey = nameKey(doc.nazivTima);
    const kontaktKey = contactKey(doc.odgovornaOsoba);
    const dupes = [];
    if (nazivKey && !keys.naziv.has(nazivKey)) { keys.naziv.add(nazivKey); set.nazivKey = nazivKey; } else dupes.push('nazivTima');
    if (kontaktKey && !keys.kontakt.has(kontaktKey)) { keys.kontakt.add(kontaktKey); set.kontaktKey = kontaktKey; } else dupes.push('odgovornaOsoba');
    if (dupes.length) {
      summary.teams.withoutDuplicateGuard.push({ _id: String(doc._id), nazivTima: doc.nazivTima, sport: sportName, duplo: dupes });
    }

    summary.teams.migrated++;
    if (dryRun) continue;

    const createdAt = doc.createdAt || doc._id.getTimestamp();
    await teams.updateOne(
      { _id: doc._id, event: { $exists: false } },
      {
        $set: {
          ...set,
          event: event._id,
          day: ids.day,
          sport: ids.sport,
          legacyDan: doc.dan,
          legacySport: doc.sport,
          status: 'confirmed',
          waitlistSeq: null,
          checkedInAt: null,
          cancelledAt: null,
          manageToken: randomToken(24),
          qrToken: randomToken(16),
          createdAt,
          updatedAt: createdAt,
        },
        $unset: { dan: '' },
      }
    );
    touchedSports.add(String(ids.sport));
  }

  // --- Brojači popunjenosti za sportove kojima su dodani timovi ---
  if (!dryRun) {
    for (const id of touchedSports) {
      const sportId = new mongoose.Types.ObjectId(id);
      const confirmedCount = await teams.countDocuments({ sport: sportId, status: 'confirmed' });
      await Sport.updateOne({ _id: sportId }, { $set: { confirmedCount } }, { timestamps: false });
    }
  }

  return summary;
}

function printSummary(summary, log = console.log) {
  const { created, teams } = summary;
  log(summary.dryRun ? '\n=== DRY RUN: ništa nije zapisano ===' : '\n=== Migracija završena ===');
  log(`Kreirano: organizacija ${created.organizations}, evenata ${created.events}, dana ${created.days}, sportova ${created.sports}, korisnika ${created.users}`);
  log(`Timovi u starom obliku: ${teams.found}`);
  log(`  migrirano: ${teams.migrated}`);
  log(`  preskočeno (nema odgovarajućeg dana ili sporta): ${teams.unmatched.length}`);
  for (const t of teams.unmatched) log(`    - ${t._id}  dan="${t.dan}"  sport="${t.sport}"  tim="${t.nazivTima}"`);
  log(`  migrirano bez zaštite od duplikata (dupla stara prijava): ${teams.withoutDuplicateGuard.length}`);
  for (const t of teams.withoutDuplicateGuard) log(`    - ${t._id}  sport="${t.sport}"  tim="${t.nazivTima}"  duplo: ${t.duplo.join(', ')}`);
}

async function main() {
  require('dotenv').config();
  const dryRun = process.argv.includes('--dry-run');
  if (!process.env.MONGO_URI) {
    console.error('MONGO_URI nije postavljen.');
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGO_URI);
  try {
    printSummary(await migrate({ dryRun }));
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Migracija nije uspjela:', err);
    process.exit(1);
  });
}

module.exports = { migrate, printSummary, ORG, EVENT };
