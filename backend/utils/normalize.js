const crypto = require('crypto');

// Ključ za usporedbu naziva: bez dijakritike, mala slova, jedan razmak između riječi.
function nameKey(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

// Ključ za kontakt (telefon, email ili ime): kao nameKey, ali bez ikakvih razmaka.
function contactKey(value) {
  return nameKey(value).replace(/\s+/g, '');
}

function randomToken(bytes = 18) {
  return crypto.randomBytes(bytes).toString('base64url');
}

module.exports = { nameKey, contactKey, randomToken };
