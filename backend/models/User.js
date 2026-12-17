const mongoose = require('mongoose');

const ROLES = ['superadmin', 'orgadmin', 'voditelj'];

const userSchema = new mongoose.Schema(
  {
    // Korisničko ime ili email, uvijek malim slovima.
    username: { type: String, required: true, trim: true, lowercase: true, minlength: 3, maxlength: 120, unique: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, required: true, enum: ROLES },
    // null samo za superadmina.
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      default: null,
      validate: {
        validator(value) {
          return this.role === 'superadmin' ? value == null : value != null;
        },
        message: 'Superadmin nema organizaciju, ostale uloge je moraju imati',
      },
    },
    // Sportovi koje voditelj smije vidjeti i uređivati.
    sports: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Sport' }],
    aktivan: { type: Boolean, default: true },
    // Povećava se kod promjene lozinke: tokeni izdani prije toga prestaju vrijediti.
    tokenVersion: { type: Number, default: 0 },
  },
  { timestamps: true }
);

userSchema.index({ organization: 1, role: 1 });

module.exports = mongoose.model('User', userSchema);
module.exports.ROLES = ROLES;
