const mongoose = require('mongoose');

const TYPES = ['confirmed', 'waitlist', 'promoted', 'cancelled'];
const STATUSES = ['pending', 'sending', 'sent', 'failed'];

// Red za slanje emailova. Prijava samo upiše posao, a pozadinski radnik ga šalje naknadno.
const emailJobSchema = new mongoose.Schema(
  {
    team: { type: mongoose.Schema.Types.ObjectId, ref: 'Team', required: true },
    event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
    type: { type: String, enum: TYPES, required: true },
    to: { type: String, required: true, trim: true, lowercase: true, maxlength: 200 },
    status: { type: String, enum: STATUSES, default: 'pending' },
    attempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date, default: Date.now },
    lastError: { type: String, maxlength: 1000 },
    sentAt: { type: Date, default: null },
  },
  { timestamps: true }
);

emailJobSchema.index({ status: 1, nextAttemptAt: 1 });
emailJobSchema.index({ team: 1, type: 1 });

module.exports = mongoose.model('EmailJob', emailJobSchema);
module.exports.TYPES = TYPES;
module.exports.STATUSES = STATUSES;
