const mongoose = require('mongoose');
const { themeSchema } = require('./theme');

const daySchema = new mongoose.Schema(
  {
    event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
    naziv: { type: String, required: true, trim: true, maxlength: 80 },
    datum: { type: Date, default: null },
    redoslijed: { type: Number, default: 0 },
    // Ako nije zadana, koristi se tema eventa.
    theme: { type: themeSchema, default: undefined },
  },
  { timestamps: true }
);

daySchema.index({ event: 1, redoslijed: 1 });
daySchema.index({ event: 1, naziv: 1 }, { unique: true });

module.exports = mongoose.model('Day', daySchema);
