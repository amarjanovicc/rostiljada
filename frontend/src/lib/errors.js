// Poruke za korisnika po kodu greške iz ugovora (docs/API.md, 1. poglavlje).

export function retryHint(seconds) {
  if (!seconds || seconds <= 0) return 'Pričekaj otprilike minutu pa pokušaj ponovno.';
  if (seconds < 60) return `Pokušaj ponovno za ${seconds} s.`;
  const minutes = Math.ceil(seconds / 60);
  return `Pokušaj ponovno za otprilike ${minutes} min.`;
}

const MESSAGES = {
  network: 'Nema veze sa serverom. Provjeri internet i pokušaj ponovno.',
  bad_request: 'Zahtjev nije ispravan. Osvježi stranicu i pokušaj ponovno.',
  validation: 'Provjeri označena polja.',
  not_open: 'Prijave još nisu otvorene.',
  closed: 'Prijave su zatvorene.',
  not_found: 'Traženi podatak ne postoji.',
  sport_full: 'Sport je u međuvremenu popunjen i više ne prima prijave.',
  duplicate_team: 'Tim s tim nazivom je već prijavljen na ovaj sport. Odaberi drugi naziv.',
  duplicate_contact: 'S ovim kontaktom već postoji prijava na ovaj sport.',
  conflict: 'Radnju trenutno nije moguće izvršiti.',
  rate_limited: 'Previše pokušaja u kratkom vremenu.',
  internal: 'Greška na serveru. Pokušaj ponovno za nekoliko trenutaka.',
  unknown: 'Dogodila se neočekivana greška. Pokušaj ponovno.',
};

/** Jedna rečenica za prikaz, za bilo koju grešku (ApiError ili nešto drugo). */
export function errorMessage(err, overrides = {}) {
  const code = err?.code || 'unknown';
  let text = overrides[code] || MESSAGES[code] || MESSAGES.unknown;
  if (code === 'rate_limited') text += ` ${retryHint(err.retryAfter)}`;
  return text;
}
