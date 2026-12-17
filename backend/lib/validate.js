const mongoose = require('mongoose');
const { E } = require('./errors');
const { SLUG_RE } = require('../models/Organization');

const OID_RE = /^[0-9a-f]{24}$/i;
// Običan email: bez razmaka, zagrada, navodnika i znakova koji bi mogli završiti u HTML-u ili zaglavlju.
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
// Stroga CSS boja: hex ili rgb()/rgba()/hsl()/hsla() samo s brojkama. Bez url(), var(), ; i }.
const NUM = '[0-9]{1,3}(?:\\.[0-9]{1,4})?';
const COLOR_RE = new RegExp(
  `^(?:#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgb|hsl)a?\\(\\s*${NUM}(?:%|deg)?(?:\\s*[, ]\\s*${NUM}%?){2}(?:\\s*[,/]\\s*${NUM}%?)?\\s*\\))$`,
  'i'
);
const THEME_KEYS = [
  'bg', 'bgOverlay', 'cardBg', 'labelColor', 'buttonBg', 'buttonText', 'buttonBorder',
  'stepCompleted', 'stepCurrent', 'stepUpcoming', 'stepTextColor',
];
// Slugovi koji bi se sudarili s frontend rutama (/login, /admin) ili s API-jem.
const RESERVED_SLUGS = new Set(['admin', 'login', 'api']);

const isId = (value) => typeof value === 'string' && OID_RE.test(value);
const toId = (value) => new mongoose.Types.ObjectId(value);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function isUrl(value) {
  // Samo apsolutni https linkovi: nikad javascript:, data:, http: ni "//host" (frontend ih stavlja u href i src).
  if (!/^https:\/\/[^\s\\"'<>`]+$/i.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

/**
 * Čita polja iz tijela zahtjeva i skuplja greške. Polje koje nije poslano vraća `undefined`
 * (kod PATCH-a se preskače); `done()` baca 400 validation ako ima grešaka.
 */
class Check {
  constructor(body, prefix = '', errors = {}) {
    this.body = isObject(body) ? body : {};
    this.prefix = prefix;
    this.errors = errors;
  }

  has(key) {
    return Object.prototype.hasOwnProperty.call(this.body, key) && this.body[key] !== undefined;
  }

  fail(key, message) {
    const name = this.prefix + key;
    if (!this.errors[name]) this.errors[name] = message;
    return undefined;
  }

  done() {
    if (Object.keys(this.errors).length) throw E.validation(this.errors);
  }

  /** Ugniježđeni objekt (npr. texts, social, features). */
  nested(key) {
    if (!this.has(key)) return null;
    if (!isObject(this.body[key])) {
      this.fail(key, 'Neispravna vrijednost');
      return null;
    }
    return new Check(this.body[key], `${this.prefix}${key}.`, this.errors);
  }

  text(key, { max, min = 0, required = false } = {}) {
    if (!this.has(key) || this.body[key] === null) {
      if (required) return this.fail(key, 'Obavezno polje');
      return this.has(key) ? '' : undefined;
    }
    const raw = this.body[key];
    if (typeof raw !== 'string') return this.fail(key, 'Mora biti tekst');
    const value = raw.trim();
    if (!value && (required || min > 0)) return this.fail(key, 'Obavezno polje');
    if (value.length < min) return this.fail(key, `Najmanje ${min} znakova`);
    if (max && value.length > max) return this.fail(key, `Najviše ${max} znakova`);
    return value;
  }

  /** Lozinka se ne trima. */
  password(key, { min = 0, required = true } = {}) {
    if (!this.has(key) || this.body[key] === null) return required ? this.fail(key, 'Obavezno polje') : undefined;
    const value = this.body[key];
    if (typeof value !== 'string' || !value) return this.fail(key, 'Obavezno polje');
    if (value.length < min) return this.fail(key, `Najmanje ${min} znakova`);
    if (value.length > 200) return this.fail(key, 'Najviše 200 znakova');
    return value;
  }

  int(key, { min, max, required = false } = {}) {
    if (!this.has(key) || this.body[key] === null) return required ? this.fail(key, 'Obavezno polje') : undefined;
    const value = this.body[key];
    if (typeof value !== 'number' || !Number.isInteger(value)) return this.fail(key, 'Mora biti cijeli broj');
    if (min !== undefined && value < min) return this.fail(key, `Najmanje ${min}`);
    if (max !== undefined && value > max) return this.fail(key, `Najviše ${max}`);
    return value;
  }

  number(key) {
    if (!this.has(key) || this.body[key] === null) return undefined;
    const value = this.body[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) return this.fail(key, 'Mora biti broj');
    return value;
  }

  bool(key) {
    if (!this.has(key) || this.body[key] === null) return undefined;
    if (typeof this.body[key] !== 'boolean') return this.fail(key, 'Mora biti da ili ne');
    return this.body[key];
  }

  /** Vraća Date, `null` (poslan null ili prazan tekst) ili `undefined` (nije poslano). */
  date(key) {
    if (!this.has(key)) return undefined;
    const raw = this.body[key];
    if (raw === null || raw === '') return null;
    if (typeof raw !== 'string' && typeof raw !== 'number') return this.fail(key, 'Neispravan datum');
    const value = new Date(raw);
    if (Number.isNaN(value.getTime())) return this.fail(key, 'Neispravan datum');
    return value;
  }

  oneOf(key, values, { required = false } = {}) {
    if (!this.has(key) || this.body[key] === null) return required ? this.fail(key, 'Obavezno polje') : undefined;
    const value = this.body[key];
    if (typeof value !== 'string' || !values.includes(value)) return this.fail(key, 'Neispravna vrijednost');
    return value;
  }

  id(key, { required = false } = {}) {
    if (!this.has(key) || this.body[key] === null || this.body[key] === '') {
      return required ? this.fail(key, 'Obavezno polje') : undefined;
    }
    if (!isId(this.body[key])) return this.fail(key, 'Neispravan ID');
    return this.body[key];
  }

  ids(key, { max = 500 } = {}) {
    if (!this.has(key)) return undefined;
    const raw = this.body[key];
    if (!Array.isArray(raw) || raw.length > max || !raw.every(isId)) return this.fail(key, 'Neispravan popis ID-eva');
    return [...new Set(raw.map((v) => v.toLowerCase()))];
  }

  slug(key, { required = false } = {}) {
    const value = this.text(key, { max: 64, required });
    if (value === undefined || value === '') return undefined;
    const slug = value.toLowerCase();
    if (!SLUG_RE.test(slug)) return this.fail(key, 'Dozvoljena su mala slova, brojke i crtice');
    return slug;
  }

  /** Vraća email malim slovima, `null` (obrisan) ili `undefined` (nije poslan). */
  email(key, { required = false } = {}) {
    if (!this.has(key) || this.body[key] === null || this.body[key] === '') {
      if (required) return this.fail(key, 'Obavezno polje');
      return this.has(key) ? null : undefined;
    }
    const raw = this.body[key];
    if (typeof raw !== 'string') return this.fail(key, 'Neispravan email');
    const value = raw.trim().toLowerCase();
    if (!value) return required ? this.fail(key, 'Obavezno polje') : null;
    if (value.length > 200 || !EMAIL_RE.test(value)) return this.fail(key, 'Neispravan email');
    return value;
  }

  /** Vraća URL, `null` (obrisan) ili `undefined` (nije poslan). */
  url(key, { required = false } = {}) {
    if (!this.has(key) || this.body[key] === null || this.body[key] === '') {
      if (required) return this.fail(key, 'Obavezno polje');
      return this.has(key) ? null : undefined;
    }
    const raw = this.body[key];
    if (typeof raw !== 'string') return this.fail(key, 'Neispravan link');
    const value = raw.trim();
    if (!value) return required ? this.fail(key, 'Obavezno polje') : null;
    if (value.length > 500 || !isUrl(value)) return this.fail(key, 'Neispravan link (mora počinjati s https://)');
    return value;
  }

  /** Vraća očišćenu temu, `null` (poslan null) ili `undefined` (nije poslano). */
  theme(key) {
    if (!this.has(key)) return undefined;
    if (this.body[key] === null) return null;
    const sub = this.nested(key);
    if (!sub) return undefined;
    const theme = {};
    for (const name of THEME_KEYS) {
      const raw = sub.body[name];
      if (raw === undefined || raw === null || raw === '') continue;
      if (typeof raw !== 'string' || raw.trim().length > 64 || !COLOR_RE.test(raw.trim())) sub.fail(name, 'Neispravna boja');
      else theme[name] = raw.trim();
    }
    return theme;
  }
}

/** Parametar iz query stringa: samo običan tekst (ne niz ni objekt). */
function queryString(query, key) {
  const value = query[key];
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string') throw E.validation({ [key]: 'Neispravna vrijednost' });
  return value;
}

module.exports = { Check, isId, toId, isObject, escapeRegex, queryString, EMAIL_RE, THEME_KEYS, RESERVED_SLUGS };
