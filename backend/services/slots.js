const { Sport, Team, Event, EmailJob } = require('../models');

/**
 * Mjesta i lista čekanja (docs/API.md, 3.2 i 3.3). `confirmedCount` se mijenja isključivo
 * kroz Sport.claimSlot / Sport.releaseSlot.
 */

/** Upisuje email posao ako event šalje emailove i tim ima adresu. Greška ne ruši zahtjev. */
async function enqueueEmail(team, type, features) {
  if (!team || !team.email) return null;
  try {
    let enabled = features ? features.email === true : null;
    if (enabled === null) {
      const event = await Event.findById(team.event).select('features').lean();
      enabled = Boolean(event && event.features && event.features.email);
    }
    if (!enabled) return null;
    return await EmailJob.create({ team: team._id, event: team.event, type, to: team.email });
  } catch (err) {
    console.error('Email posao nije upisan:', err);
    return null;
  }
}

/** Prvi tim s liste čekanja postaje potvrđen. Brojač se ne dira: pozivatelj već drži mjesto. */
async function promoteNext(sportId) {
  const next = await Team.findOneAndUpdate(
    { sport: sportId, status: 'waitlist' },
    { $set: { status: 'confirmed', waitlistSeq: null } },
    { sort: { waitlistSeq: 1 }, new: true }
  );
  if (next) await enqueueEmail(next, 'promoted');
  return next;
}

/**
 * Puni slobodna mjesta s liste čekanja: claimSlot -> promoviraj sljedećeg; ako nema nikoga,
 * releaseSlot. Nakon svakog releaseSlot ponovno se provjerava lista, jer se u međuvremenu mogla
 * upisati prijava koja je vidjela popunjen sport. Vraća broj promoviranih timova.
 */
async function fillFromWaitlist(sportId) {
  let promoted = 0;
  for (let i = 0; i < 100000; i += 1) {
    if (!(await Team.exists({ sport: sportId, status: 'waitlist' }))) break;
    if (!(await Sport.claimSlot(sportId))) break;
    if (await promoteNext(sportId)) promoted += 1;
    else await Sport.releaseSlot(sportId);
  }
  return promoted;
}

/** Vraća zauzeto mjesto (neuspjela prijava) i nudi ga listi čekanja ako netko čeka. */
async function releaseAndSettle(sportId) {
  await Sport.releaseSlot(sportId);
  await fillFromWaitlist(sportId);
}

/** Mjesto potvrđenog tima koji odlazi predaje se sljedećem s liste; ako nema nikoga, oslobađa se. */
async function handOverSlot(sportId) {
  const next = await promoteNext(sportId);
  if (next) return next;
  await releaseAndSettle(sportId);
  return null;
}

/**
 * Storniranje jednim atomskim upitom. Vraća stanje prije storniranja ili null ako nije bilo
 * što stornirati (već stornirano ili ne zadovoljava `extraFilter`).
 */
async function cancelTeam(teamId, extraFilter = {}) {
  const before = await Team.findOneAndUpdate(
    { ...extraFilter, _id: teamId, status: { $ne: 'cancelled' } },
    { $set: { status: 'cancelled', cancelledAt: new Date(), waitlistSeq: null }, $unset: Team.CANCEL_UNSET }
  );
  if (!before) return null;
  if (before.status === 'confirmed') await handOverSlot(before.sport);
  await enqueueEmail(before, 'cancelled');
  return before;
}

/** Trajno brisanje, s predajom mjesta ako je tim bio potvrđen. */
async function deleteTeam(teamId) {
  const before = await Team.findOneAndDelete({ _id: teamId });
  if (!before) return null;
  if (before.status === 'confirmed') await handOverSlot(before.sport);
  await EmailJob.deleteMany({ team: before._id, status: 'pending' });
  return before;
}

/** Redni broj na listi čekanja (1 = prvi) ili null ako tim nije na listi. */
async function waitlistPosition(team) {
  if (!team || team.status !== 'waitlist' || team.waitlistSeq == null) return null;
  return Team.countDocuments({ sport: team.sport, status: 'waitlist', waitlistSeq: { $lte: team.waitlistSeq } });
}

/** Redni brojevi za više timova odjednom: Map(teamId -> pozicija). */
async function waitlistPositions(teams) {
  const sportIds = [...new Set(teams.filter((t) => t.status === 'waitlist').map((t) => String(t.sport)))];
  const positions = new Map();
  if (!sportIds.length) return positions;
  const rows = await Team.find({ sport: { $in: sportIds }, status: 'waitlist' })
    .select('sport waitlistSeq')
    .sort({ sport: 1, waitlistSeq: 1 })
    .lean();
  const counters = new Map();
  for (const row of rows) {
    const key = String(row.sport);
    const n = (counters.get(key) || 0) + 1;
    counters.set(key, n);
    positions.set(String(row._id), n);
  }
  return positions;
}

module.exports = {
  enqueueEmail, promoteNext, fillFromWaitlist, releaseAndSettle, handOverSlot, cancelTeam, deleteTeam,
  waitlistPosition, waitlistPositions,
};
