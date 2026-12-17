const mongoose = require('mongoose');

const int = (extra) => ({
  type: Number,
  validate: { validator: Number.isInteger, message: '{PATH} mora biti cijeli broj' },
  ...extra,
});

const sportSchema = new mongoose.Schema(
  {
    event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
    day: { type: mongoose.Schema.Types.ObjectId, ref: 'Day', required: true },
    naziv: { type: String, required: true, trim: true, maxlength: 120 },
    voditelj: { type: String, trim: true, maxlength: 120, default: '' },
    vrijeme: { type: String, trim: true, maxlength: 200, default: '' },
    lokacija: { type: String, trim: true, maxlength: 200, default: '' },
    opis: { type: String, trim: true, maxlength: 2000, default: '' },
    minClanovi: int({ min: 1, max: 50, default: 1 }),
    maxClanovi: int({ min: 1, max: 50, required: true }),
    maxTimovi: int({ min: 0, max: 100000, required: true }),
    aktivan: { type: Boolean, default: true },
    redoslijed: { type: Number, default: 0 },
    // Broj potvrđenih timova. Mijenja se ISKLJUČIVO atomski (claimSlot / releaseSlot).
    confirmedCount: int({ min: 0, default: 0 }),
    // Brojač za redoslijed na listi čekanja (nextWaitlistSeq).
    waitlistSeq: int({ min: 0, default: 0 }),
  },
  { timestamps: true }
);

sportSchema.index({ event: 1, day: 1, redoslijed: 1 });
sportSchema.index({ day: 1, naziv: 1 }, { unique: true });

sportSchema.path('maxClanovi').validate(function (value) {
  return value >= (this.minClanovi ?? 1);
}, 'maxClanovi ne smije biti manji od minClanovi');

/**
 * Atomski zauzima jedno mjesto. Vraća ažurirani sport ili null ako je popunjen ili neaktivan.
 * Jedan upit i provjerava i povećava brojač, pa paralelne prijave ne mogu prijeći maxTimovi.
 */
sportSchema.statics.claimSlot = function (sportId) {
  return this.findOneAndUpdate(
    { _id: sportId, aktivan: true, $expr: { $lt: ['$confirmedCount', '$maxTimovi'] } },
    { $inc: { confirmedCount: 1 } },
    { new: true }
  );
};

/** Oslobađa jedno mjesto (odustajanje, brisanje, neuspjelo spremanje tima nakon claimSlot). */
sportSchema.statics.releaseSlot = function (sportId) {
  return this.findOneAndUpdate(
    { _id: sportId, confirmedCount: { $gt: 0 } },
    { $inc: { confirmedCount: -1 } },
    { new: true }
  );
};

/**
 * Sljedeći redni broj za listu čekanja (manji broj = ranije na redu). Vraća null ako sport ne
 * postoji ili je neaktivan (neaktivan sport ne prima nove prijave, ni na listu čekanja).
 */
sportSchema.statics.nextWaitlistSeq = async function (sportId) {
  const sport = await this.findOneAndUpdate({ _id: sportId, aktivan: true }, { $inc: { waitlistSeq: 1 } }, { new: true });
  return sport ? sport.waitlistSeq : null;
};

module.exports = mongoose.model('Sport', sportSchema);
