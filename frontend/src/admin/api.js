import axios from 'axios';

const TOKEN_KEY = 'admin_token';

export const getToken = () => {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
};

export const setToken = (token) => {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* localStorage nedostupan: sesija traje do osvježavanja stranice */
  }
};

/** Greška s porukom iz ugovora (`error.message`), kodom i poljima. */
export class ApiError extends Error {
  constructor({ status, code, message, fields, reason }) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fields = fields || {};
    // Strojno čitljiv razlog kod `conflict` (npr. check-in: `waitlist` | `cancelled`), inače null.
    this.reason = reason || null;
  }
}

const FALLBACK = {
  0: 'Nema veze sa serverom. Provjerite internet i pokušajte ponovno.',
  401: 'Sesija je istekla. Prijavite se ponovno.',
  403: 'Nemate pravo na ovu radnju.',
  404: 'Traženi zapis ne postoji.',
  409: 'Radnja je u sukobu s trenutnim stanjem.',
  429: 'Previše zahtjeva. Pričekajte trenutak pa pokušajte ponovno.',
};

const ORG_KEY = 'admin_org';
export const getStoredOrgId = () => {
  try {
    return localStorage.getItem(ORG_KEY);
  } catch {
    return null;
  }
};
export const setStoredOrgId = (id) => {
  try {
    if (id) localStorage.setItem(ORG_KEY, id);
    else localStorage.removeItem(ORG_KEY);
  } catch {
    /* nije kritično */
  }
};

/** Odjava ili odbijen token: briše token i sve što je admin spremio u preglednik. */
export const clearSession = () => {
  setToken(null);
  setStoredOrgId(null);
};

let onForbidden = null;
/** Registrira funkciju koja se poziva na 403 (uloga se možda promijenila usred sesije). */
export const setForbiddenHandler = (fn) => {
  onForbidden = fn;
};

let onUnauthorized = null;
/** Registrira funkciju koja se poziva kad server odbije token (401). */
export const setUnauthorizedHandler = (fn) => {
  onUnauthorized = fn;
};

const http = axios.create({ baseURL: import.meta.env.VITE_API_URL || '' });

http.interceptors.request.use((config) => {
  const token = getToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

async function readBody(data) {
  // CSV export traži blob, pa i greška stiže kao blob.
  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    try {
      return JSON.parse(await data.text());
    } catch {
      return null;
    }
  }
  return data;
}

async function toApiError(err) {
  if (axios.isCancel(err)) return err;
  const res = err.response;
  if (!res) return new ApiError({ status: 0, code: 'network', message: FALLBACK[0] });
  const body = await readBody(res.data);
  const e = body && body.error ? body.error : {};
  let message = e.message || FALLBACK[res.status] || 'Dogodila se neočekivana greška. Pokušajte ponovno.';
  if (res.status === 429 && res.headers?.['retry-after']) {
    message += ` (ponovno za ${res.headers['retry-after']} s)`;
  }
  return new ApiError({
    status: res.status,
    code: e.code || (res.status === 401 ? 'unauthenticated' : 'unknown'),
    message,
    fields: e.fields,
    reason: typeof e.reason === 'string' ? e.reason : null,
  });
}

http.interceptors.response.use(
  (res) => res,
  async (err) => {
    const apiErr = await toApiError(err);
    // 401 `invalid_credentials` je kriva lozinka (login, promjena lozinke), a ne istekla sesija.
    if (apiErr.status === 401 && apiErr.code !== 'invalid_credentials') {
      clearSession();
      if (onUnauthorized) onUnauthorized(apiErr);
    } else if (apiErr.status === 403 && apiErr.code === 'forbidden' && onForbidden) {
      onForbidden(apiErr);
    }
    throw apiErr;
  }
);

export const isCancel = (err) => axios.isCancel(err);

const clean = (params) => {
  const out = {};
  Object.entries(params || {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') out[k] = v;
  });
  return out;
};

// Ugovor kaže da kreiranje i izmjena vraćaju "resurs". Ako ga server ipak omota
// (npr. `{ event: {...} }`, kao što auth vraća `{ user }`), prihvati oba oblika.
const one = (key) => (data) => (data && typeof data === 'object' && !data.id && data[key] && typeof data[key] === 'object' ? data[key] : data);

const get = (url, params, signal) => http.get(url, { params: clean(params), signal }).then((r) => r.data);
const post = (url, body) => http.post(url, body ?? {}).then((r) => r.data);
const patch = (url, body) => http.patch(url, body).then((r) => r.data);
const put = (url, body) => http.put(url, body).then((r) => r.data);
const del = (url) => http.delete(url).then((r) => r.data);

export const api = {
  // Autentikacija
  login: (username, password) => post('/api/auth/login', { username, password }),
  me: (signal) => get('/api/auth/me', null, signal),
  changePassword: (currentPassword, newPassword) => post('/api/auth/password', { currentPassword, newPassword }),

  // Organizacije
  listOrganizations: (signal) => get('/api/admin/organizations', null, signal),
  getOrganization: (id, signal) => get(`/api/admin/organizations/${id}`, null, signal).then(one('organization')),
  createOrganization: (body) => post('/api/admin/organizations', body).then(one('organization')),
  updateOrganization: (id, body) => patch(`/api/admin/organizations/${id}`, body).then(one('organization')),
  deleteOrganization: (id) => del(`/api/admin/organizations/${id}`),

  // Korisnici
  listUsers: (params, signal) => get('/api/admin/users', params, signal),
  createUser: (body) => post('/api/admin/users', body).then(one('user')),
  updateUser: (id, body) => patch(`/api/admin/users/${id}`, body).then(one('user')),
  deleteUser: (id) => del(`/api/admin/users/${id}`),

  // Eventi
  listEvents: (params, signal) => get('/api/admin/events', params, signal),
  getEvent: (id, signal) => get(`/api/admin/events/${id}`, null, signal).then(one('event')),
  createEvent: (body) => post('/api/admin/events', body).then(one('event')),
  updateEvent: (id, body) => patch(`/api/admin/events/${id}`, body).then(one('event')),
  setEventStatus: (id, status) => post(`/api/admin/events/${id}/status`, { status }).then(one('event')),
  duplicateEvent: (id, body) => post(`/api/admin/events/${id}/duplicate`, body).then(one('event')),
  deleteEvent: (id) => del(`/api/admin/events/${id}`),

  // Dani
  createDay: (eventId, body) => post(`/api/admin/events/${eventId}/days`, body).then(one('day')),
  updateDay: (id, body) => patch(`/api/admin/days/${id}`, body).then(one('day')),
  deleteDay: (id) => del(`/api/admin/days/${id}`),
  orderDays: (eventId, ids) => put(`/api/admin/events/${eventId}/days/order`, { ids }),

  // Sportovi
  createSport: (dayId, body) => post(`/api/admin/days/${dayId}/sports`, body).then(one('sport')),
  updateSport: (id, body) => patch(`/api/admin/sports/${id}`, body).then(one('sport')),
  deleteSport: (id) => del(`/api/admin/sports/${id}`),
  orderSports: (dayId, ids) => put(`/api/admin/days/${dayId}/sports/order`, { ids }),

  // Prijave
  listTeams: (eventId, params, signal) => get(`/api/admin/events/${eventId}/teams`, params, signal),
  getTeam: (id, signal) => get(`/api/admin/teams/${id}`, null, signal).then(one('team')),
  updateTeam: (id, body) => patch(`/api/admin/teams/${id}`, body).then(one('team')),
  cancelTeam: (id) => post(`/api/admin/teams/${id}/cancel`),
  deleteTeam: (id) => del(`/api/admin/teams/${id}`),
  exportTeams: async (eventId, params) => {
    const res = await http.get(`/api/admin/events/${eventId}/teams/export`, {
      params: clean(params),
      responseType: 'blob',
    });
    const cd = res.headers?.['content-disposition'] || '';
    const match = /filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i.exec(cd);
    let filename = null;
    if (match) {
      try {
        filename = decodeURIComponent(match[1] || match[2]);
      } catch {
        filename = match[1] || match[2];
      }
    }
    return { blob: res.data, filename };
  },

  // Check-in
  checkInByToken: (qrToken) => post('/api/admin/check-in', { qrToken }),
  checkInTeam: (id) => post(`/api/admin/teams/${id}/check-in`),
  undoCheckIn: (id) => del(`/api/admin/teams/${id}/check-in`),
};
