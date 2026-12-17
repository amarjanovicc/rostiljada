const mongoose = require('mongoose');
const { nameKey, contactKey, randomToken } = require('../utils/normalize');

const STATUSES = ['confirmed', 'waitlist', 'cancelled'];
const MAX_MEMBERS = 50;

const teamSchema = new mongoose.Schema(
  {
    event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
    day: { type: mongoose.Schema.Types.ObjectId, ref: 'Day', required: true },
    sport: { type: mongoose.Schema.Types.ObjectId, ref: 'Sport', required: true },
    nazivTima: { type: String, required: true, trim: true, maxlength: 80 },
    odgovornaOsoba: { type: String, required: true, trim: true, maxlength: 120 },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      maxlength: 200,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Neispravan email'],
    },
    clanovi: {
      type: [{ type: String, trim: true, maxlength: 80 }],
      required: true,
      validate: [
        { validator: (v) => Array.isArray(v) && v.length >= 1 && v.length <= MAX_MEMBERS, message: 'Neispravan broj članova' },
        { validator: (v) => v.every((c) => typeof c === 'string' && c.trim().length > 0), message: 'Ime člana ne smije biti prazno' },
      ],
    },
    status: { type: String, enum: STATUSES, default: 'confirmed' },
    // Redni broj na listi čekanja (Sport.nextWaitlistSeq); null ako tim nije na listi.
    waitlistSeq: { type: Number, default: null },
    // Tajni link za odustajanje i javni token za QR kod.
    manageToken: { type: String, default: () => randomToken(24) },
    qrToken: { type: String, default: () => randomToken(16) },
    // Klijentov ključ idempotentnosti prijave (UUID). Samo uz javnu prijavu; ponovljen zahtjev vraća isti tim.
    requestId: { type: String },
    checkedInAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    // Normalizirani ključevi za zaštitu od duplih prijava. Postoje samo dok prijava nije stornirana.
    nazivKey: { type: String },
    kontaktKey: { type: String },
    // Izvorne vrijednosti iz stare sheme (samo migrirani timovi).
    legacyDan: { type: String },
    legacySport: { type: String },
  },
  { timestamps: true }
);

const onlyStrings = (field) => ({ [field]: { $type: 'string' } });

teamSchema.index({ sport: 1, status: 1, waitlistSeq: 1 });
teamSchema.index({ event: 1, status: 1, createdAt: 1 });
teamSchema.index({ manageToken: 1 }, { unique: true, partialFilterExpression: onlyStrings('manageToken') });
teamSchema.index({ qrToken: 1 }, { unique: true, partialFilterExpression: onlyStrings('qrToken') });
teamSchema.index({ requestId: 1 }, { unique: true, partialFilterExpression: onlyStrings('requestId'), name: 'unique_request_id' });
teamSchema.index(
  { sport: 1, nazivKey: 1 },
  { unique: true, partialFilterExpression: onlyStrings('nazivKey'), name: 'unique_team_name_per_sport' }
);
teamSchema.index(
  { sport: 1, kontaktKey: 1 },
  { unique: true, partialFilterExpression: onlyStrings('kontaktKey'), name: 'unique_contact_per_sport' }
);

// Ključevi prate naziv, kontakt i status kod svakog save(). Upiti tipa updateOne zaobilaze
// ovaj hook: kod storniranja takvim upitom treba ručno dodati TeamModel.CANCEL_UNSET.
teamSchema.pre('validate', function () {
  if (this.status === 'cancelled') {
    this.nazivKey = undefined;
    this.kontaktKey = undefined;
    this.waitlistSeq = null;
  } else {
    this.nazivKey = nameKey(this.nazivTima) || undefined;
    this.kontaktKey = contactKey(this.odgovornaOsoba) || undefined;
  }
});

const Team = mongoose.model('Team', teamSchema);

Team.STATUSES = STATUSES;
Team.CANCEL_UNSET = Object.freeze({ nazivKey: '', kontaktKey: '' });
/** Prepoznaje grešku jedinstvenog indeksa i vraća koje je polje duplo: 'nazivTima' | 'odgovornaOsoba' | null. */
Team.duplicateField = (err) => {
  if (!err || err.code !== 11000) return null;
  const text = `${err.message} ${JSON.stringify(err.keyPattern || {})}`;
  if (text.includes('nazivKey')) return 'nazivTima';
  if (text.includes('kontaktKey')) return 'odgovornaOsoba';
  return null;
};

/** Je li greška jedinstvenog indeksa na `requestId` (istovremeni ponovljeni zahtjev). */
Team.isDuplicateRequest = (err) => {
  if (!err || err.code !== 11000) return false;
  return `${err.message} ${JSON.stringify(err.keyPattern || {})}`.includes('requestId');
};

module.exports = Team;
