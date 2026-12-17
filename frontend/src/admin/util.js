import { useCallback, useEffect, useRef, useState } from 'react';
import { isCancel } from './api';

export const cx = (...parts) => parts.filter(Boolean).join(' ');

export const ROLE_LABEL = {
  superadmin: 'Superadmin',
  orgadmin: 'Administrator',
  voditelj: 'Voditelj sporta',
};

export const EVENT_STATUS = {
  draft: { label: 'Skica', tone: 'slate' },
  active: { label: 'Aktivan', tone: 'green' },
  archived: { label: 'Arhiviran', tone: 'amber' },
};

export const TEAM_STATUS = {
  confirmed: { label: 'Potvrđen', tone: 'green' },
  waitlist: { label: 'Lista čekanja', tone: 'amber' },
  cancelled: { label: 'Storniran', tone: 'red' },
};

// Rezervna kopija `DEFAULT_THEME` iz backend/models/theme.js. Mjerodavna je `defaultTheme` iz
// GET /api/admin/events/:id; ovo se koristi samo ako to polje nedostaje.
export const DEFAULT_THEME = {
  bg: '#ffffff',
  bgOverlay: '#ffffff',
  cardBg: '#ffffff',
  labelColor: '#d02241',
  buttonBg: '#d02241',
  buttonText: '#ffffff',
  buttonBorder: '#ec6c6d',
  stepCompleted: '#ec6c6d',
  stepCurrent: '#d02241',
  stepUpcoming: '#f5d6d7',
  stepTextColor: '#ffffff',
};

export const THEME_FIELDS = [
  { key: 'bg', label: 'Pozadina stranice' },
  { key: 'bgOverlay', label: 'Sloj preko pozadine' },
  { key: 'cardBg', label: 'Pozadina kartice' },
  { key: 'labelColor', label: 'Naslovi i oznake' },
  { key: 'buttonBg', label: 'Gumb: pozadina' },
  { key: 'buttonText', label: 'Gumb: tekst' },
  { key: 'buttonBorder', label: 'Gumb: obrub' },
  { key: 'stepCurrent', label: 'Korak: trenutni' },
  { key: 'stepCompleted', label: 'Korak: završen' },
  { key: 'stepUpcoming', label: 'Korak: sljedeći' },
  { key: 'stepTextColor', label: 'Korak: broj' },
];

/** Tema bez praznih vrijednosti (prazno = "koristi zadano"). */
export function compactTheme(theme) {
  const out = {};
  Object.entries(theme || {}).forEach(([k, v]) => {
    if (typeof v === 'string' && v.trim()) out[k] = v.trim();
  });
  return out;
}

export function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const pad = (n) => String(n).padStart(2, '0');

/** ISO (UTC) → vrijednost za `<input type="datetime-local">` u lokalnom vremenu. */
export function isoToLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Vrijednost `datetime-local` (lokalno vrijeme) → ISO u UTC-u, ili null. */
export function localInputToIso(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Datum dana je kalendarski datum spremljen kao ponoć u UTC-u. */
export function isoToDateInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function dateInputToIso(value) {
  return value ? `${value}T00:00:00.000Z` : null;
}

export function formatDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('hr-HR', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function formatTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('hr-HR', { hour: '2-digit', minute: '2-digit' });
}

export function formatDay(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('hr-HR', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'numeric', year: 'numeric' });
}

export function publicUrl(orgSlug) {
  return `${window.location.origin}/${orgSlug || ''}`;
}

/** ID reference koja može biti string ili ugniježđeni objekt `{ id }`. */
export const refId = (ref) => (ref && typeof ref === 'object' ? ref.id : ref) || null;

/**
 * Dohvat podataka s prekidom pri odlasku sa stranice.
 * Vraća { data, error, loading, reload }; `reload()` vraća promise i ne prikazuje spinner preko postojećih podataka.
 */
export function useLoad(fn, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const ctrlRef = useRef(null);

  const run = useCallback((fresh) => {
    if (ctrlRef.current) ctrlRef.current.abort();
    const ctrl = new AbortController();
    ctrlRef.current = ctrl;
    setState((s) => (fresh ? { data: null, error: null, loading: true } : { ...s, loading: true }));
    return Promise.resolve()
      .then(() => fnRef.current(ctrl.signal))
      .then((data) => {
        if (!ctrl.signal.aborted) setState({ data, error: null, loading: false });
        return data;
      })
      .catch((error) => {
        if (ctrl.signal.aborted || isCancel(error)) return null;
        setState((s) => ({ data: fresh ? null : s.data, error, loading: false }));
        return null;
      });
  }, []);

  useEffect(() => {
    run(true);
    return () => {
      if (ctrlRef.current) ctrlRef.current.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  const reload = useCallback(() => run(false), [run]);
  return { ...state, reload };
}

export function useDebounced(value, delay = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

/**
 * QR kod prijave kodira URL čija putanja završava s `/p/{qrToken}`. Token je base64url
 * (slova, brojke, `-`, `_`). Prihvaća se samo taj oblik ili sam token; očitani URL se nikad
 * ne otvara ni dohvaća, iz njega se samo izdvaja token. Sve ostalo vraća null ("nepoznat kod").
 */
const QR_TOKEN = /^[A-Za-z0-9_-]{16,64}$/;
export function extractQrToken(text) {
  const value = String(text || '').trim();
  if (!value || value.length > 2048) return null;
  if (QR_TOKEN.test(value)) return value;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const match = /\/p\/([^/]+)\/?$/.exec(url.pathname);
  return match && QR_TOKEN.test(match[1]) ? match[1] : null;
}

/** Vraća normaliziranu adresu ako je apsolutni `https:` URL, inače null. */
export function httpsUrl(value) {
  const v = String(value || '').trim();
  if (!v || /\s/.test(v)) return null;
  try {
    const url = new URL(v);
    return url.protocol === 'https:' && url.hostname ? url.href : null;
  } catch {
    return null;
  }
}

const HEX_COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNC_COLOR = /^(?:rgb|hsl)a?\(\s*-?[\d.]+(?:%|deg)?(?:\s*[,\s]\s*-?[\d.]+%?){2}(?:\s*[,/]\s*[\d.]+%?)?\s*\)$/i;
/** Stroga provjera boje: samo hex, rgb()/rgba() i hsl()/hsla(). Ništa drugo ne ulazi u stil. */
export function isStrictColor(value) {
  const v = String(value || '').trim();
  if (!v || v.length > 64) return false;
  if (!HEX_COLOR.test(v) && !FUNC_COLOR.test(v)) return false;
  return typeof CSS === 'undefined' || !CSS.supports || CSS.supports('color', v);
}
