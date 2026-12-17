const dayFmt = new Intl.DateTimeFormat('hr-HR', { weekday: 'long', day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'UTC' });
const dateTimeFmt = new Intl.DateTimeFormat('hr-HR', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const timeFmt = new Intl.DateTimeFormat('hr-HR', { hour: '2-digit', minute: '2-digit' });

function parse(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Datum dana natjecanja. `datum` je ponoć u UTC-u, pa se formatira u UTC-u da se ne pomakne. */
export function formatDay(iso) {
  const d = parse(iso);
  return d ? dayFmt.format(d) : '';
}

/** Trenutak (otvaranje prijava, dolazak) u vremenskoj zoni uređaja. */
export function formatDateTime(iso) {
  const d = parse(iso);
  return d ? dateTimeFmt.format(d) : '';
}

export function formatTime(iso) {
  const d = parse(iso);
  return d ? timeFmt.format(d) : '';
}

/** Naziv dana s datumom, npr. "Dan 1 (srijeda, 27. 5. 2026.)". */
export function dayLabel(day) {
  if (!day) return '';
  const date = formatDay(day.datum);
  return date ? `${day.naziv} (${date})` : day.naziv;
}

/**
 * Adrese iz API-ja (logo, sponzori, društvene mreže) koriste se samo ako su
 * apsolutne `https:` adrese. Sve ostalo (http:, javascript:, data:, relativne) vraća null.
 */
export function safeUrl(url) {
  if (typeof url !== 'string') return null;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' && parsed.hostname ? parsed.href : null;
  } catch {
    return null;
  }
}

const PLAIN_EMAIL = /^[a-z0-9._+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

/** Email za `mailto:` samo ako je obična adresa (bez ?subject=, zareza, razmaka...). */
export function safeEmail(email) {
  if (typeof email !== 'string') return null;
  const trimmed = email.trim();
  return trimmed.length <= 200 && PLAIN_EMAIL.test(trimmed) ? trimmed : null;
}

/** "tim" / "tima" / "timova" prema broju. */
export function plural(n, one, few, many) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}
