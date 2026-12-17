const mongoose = require('mongoose');

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

const organizationSchema = new mongoose.Schema(
  {
    naziv: { type: String, required: true, trim: true, maxlength: 120 },
    slug: { type: String, required: true, trim: true, lowercase: true, match: SLUG_RE, unique: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Organization', organizationSchema);
module.exports.SLUG_RE = SLUG_RE;
