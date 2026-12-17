// Mali klijent za javni API (docs/API.md, poglavlja 1 i 5).

const BASE = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');

/**
 * Greška iz API-ja u obliku iz ugovora:
 *   { error: { code, message, fields? } }
 * `code` je uvijek postavljen; uz kodove iz ugovora postoje i dva klijentska:
 * `network` (zahtjev nije stigao do servera ili je istekao) i `unknown`
 * (odgovor nije u dogovorenom obliku).
 */
export class ApiError extends Error {
  constructor({ status = 0, code = 'unknown', message = '', fields = null, retryAfter = null, opensAt = null }) {
    super(message || code);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    /** Poruka sa servera (hrvatski, smije se prikazati), ili prazan string. */
    this.serverMessage = message || '';
    /** { polje: poruka } kod `validation`, inače null. */
    this.fields = fields;
    /** Sekunde do ponovnog pokušaja kod `rate_limited`, ako ih server pošalje. */
    this.retryAfter = retryAfter;
    /** ISO vrijeme otvaranja kod `not_open`, ako ga server pošalje. */
    this.opensAt = opensAt;
  }
}

const STATUS_CODES = { 400: 'bad_request', 404: 'not_found', 429: 'rate_limited', 500: 'internal' };

function parseRetryAfter(value) {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  const date = Date.parse(value);
  if (Number.isNaN(date)) return null;
  return Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

export async function request(method, path, { body, timeout = 20000, headers } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  let res;
  try {
    res = await fetch(`${BASE}/api${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch {
    throw new ApiError({ code: 'network' });
  } finally {
    clearTimeout(timer);
  }

  let data = null;
  if (res.status !== 204) {
    try {
      data = await res.json();
    } catch {
      data = null;
    }
  }

  if (res.ok) return data;

  const err = data && typeof data.error === 'object' && data.error ? data.error : {};
  throw new ApiError({
    status: res.status,
    code: typeof err.code === 'string' ? err.code : STATUS_CODES[res.status] || (res.status >= 500 ? 'internal' : 'unknown'),
    message: typeof err.message === 'string' ? err.message : '',
    fields: err.fields && typeof err.fields === 'object' ? err.fields : null,
    retryAfter: parseRetryAfter(res.headers.get('Retry-After')),
    opensAt: err.opensAt || data?.opensAt || null,
  });
}

const enc = encodeURIComponent;

export const publicApi = {
  /** Aktivni event organizacije. Dodaje `clockOffset` (server - uređaj, ms) za odbrojavanje po serverskom satu. */
  async getConfig(orgSlug) {
    const sentAt = Date.now();
    const data = await request('GET', `/public/${enc(orgSlug)}`);
    return { ...data, clockOffset: clockOffset(data?.serverTime, sentAt, Date.now()) };
  },
  createTeam: (orgSlug, payload) => request('POST', `/public/${enc(orgSlug)}/teams`, { body: payload }),
  getProof: (qrToken) => request('GET', `/public/teams/${enc(qrToken)}`),
  getManage: (manageToken) => request('GET', `/public/manage/${enc(manageToken)}`),
  cancel: (manageToken) => request('POST', `/public/manage/${enc(manageToken)}/cancel`),
};

/** Razlika serverskog i lokalnog sata u ms (server - uređaj), uz sredinu trajanja zahtjeva. */
function clockOffset(serverTime, sentAt, receivedAt) {
  const server = Date.parse(serverTime);
  if (Number.isNaN(server)) return 0;
  return server - (sentAt + receivedAt) / 2;
}
