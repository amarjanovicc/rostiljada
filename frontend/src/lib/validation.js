// Pravila za prijavu tima, ista kao na serveru (docs/API.md, 3.4).

export const LIMITS = { nazivTima: 80, odgovornaOsoba: 120, email: 200, clan: 80 };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Ista pravila kao na serveru (docs/API.md, 3.4). Vraća { polje: poruka }. */
export function validateTeam(form, sport, emailRequired) {
  const errors = {};
  const min = sport.minClanovi ?? 1;
  const max = sport.maxClanovi ?? min;

  if (!form.nazivTima.trim()) errors.nazivTima = 'Upiši naziv tima.';
  else if (form.nazivTima.trim().length > LIMITS.nazivTima) errors.nazivTima = `Naziv smije imati najviše ${LIMITS.nazivTima} znakova.`;

  if (!form.odgovornaOsoba.trim()) errors.odgovornaOsoba = 'Upiši kontakt broj.';
  else if (form.odgovornaOsoba.trim().length > LIMITS.odgovornaOsoba) errors.odgovornaOsoba = `Kontakt smije imati najviše ${LIMITS.odgovornaOsoba} znakova.`;

  const email = form.email.trim();
  if (!email) {
    if (emailRequired) errors.email = 'Upiši email adresu.';
  } else if (!EMAIL_RE.test(email) || email.length > LIMITS.email) {
    errors.email = 'Email adresa nije ispravna.';
  }

  form.clanovi.forEach((clan, i) => {
    if (!clan.trim()) errors[`clanovi.${i}`] = 'Upiši ime člana.';
    else if (clan.trim().length > LIMITS.clan) errors[`clanovi.${i}`] = `Ime smije imati najviše ${LIMITS.clan} znakova.`;
  });
  if (form.clanovi.length < min || form.clanovi.length > max) {
    errors.clanovi = min === max ? `Tim mora imati točno ${min} ${min === 1 ? 'člana' : 'članova'}.` : `Tim mora imati između ${min} i ${max} članova.`;
  }

  return errors;
}
