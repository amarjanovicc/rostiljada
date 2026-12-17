/** Stanje popunjenosti sporta: slobodno, lista čekanja ili popunjeno. */
export function sportAvailability(sport, waitlistEnabled) {
  const free = Math.max(0, (sport.maxTimovi ?? 0) - (sport.confirmedCount ?? 0));
  const full = sport.full ?? free === 0;
  if (!full) return { state: 'free', free };
  return { state: waitlistEnabled ? 'waitlist' : 'full', free: 0 };
}
