const mongoose = require('mongoose');
const { themeSchema, DEFAULT_THEME } = require('./theme');
const { SLUG_RE } = require('./Organization');

const STATUSES = ['draft', 'active', 'archived'];
const url = { type: String, trim: true, maxlength: 500 };

const eventSchema = new mongoose.Schema(
  {
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true },
    naziv: { type: String, required: true, trim: true, maxlength: 160 },
    slug: { type: String, required: true, trim: true, lowercase: true, match: SLUG_RE },
    status: { type: String, enum: STATUSES, default: 'draft' },
    // Prijave se primaju samo kad je status 'active' i opensAt <= sada < closesAt (null = bez granice).
    opensAt: { type: Date, default: null },
    closesAt: { type: Date, default: null },
    texts: {
      naslov: { type: String, trim: true, maxlength: 160, default: '' },
      podnaslov: { type: String, trim: true, maxlength: 300, default: '' },
      intro: { type: String, trim: true, maxlength: 2000, default: '' },
      footer: { type: String, trim: true, maxlength: 300, default: '' },
    },
    theme: { type: themeSchema, default: () => ({ ...DEFAULT_THEME }) },
    logoUrl: url,
    sponsorLogos: [{ _id: false, url: { ...url, required: true }, alt: { type: String, trim: true, maxlength: 120, default: '' } }],
    social: { instagram: url, facebook: url, youtube: url, web: url },
    contactEmail: { type: String, trim: true, lowercase: true, maxlength: 200 },
    features: {
      waitlist: { type: Boolean, default: true },
      checkIn: { type: Boolean, default: false },
      email: { type: Boolean, default: false },
    },
  },
  { timestamps: true }
);

eventSchema.index({ organization: 1, slug: 1 }, { unique: true });
// Najviše jedan aktivan event po organizaciji.
eventSchema.index(
  { organization: 1 },
  { unique: true, partialFilterExpression: { status: 'active' }, name: 'one_active_event_per_org' }
);

eventSchema.path('closesAt').validate(function (value) {
  return !value || !this.opensAt || value > this.opensAt;
}, 'closesAt mora biti nakon opensAt');

module.exports = mongoose.model('Event', eventSchema);
module.exports.STATUSES = STATUSES;
