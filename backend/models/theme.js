const mongoose = require('mongoose');

const color = { type: String, trim: true, maxlength: 64 };

// Boje teme. Ključevi prate nekadašnji frontend `themes.js`, ali su spljošteni
// (label.color -> labelColor, button.* -> button*), da se mogu mapirati na CSS varijable.
const themeSchema = new mongoose.Schema(
  {
    bg: color,
    bgOverlay: color,
    cardBg: color,
    labelColor: color,
    buttonBg: color,
    buttonText: color,
    buttonBorder: color,
    stepCompleted: color,
    stepCurrent: color,
    stepUpcoming: color,
    stepTextColor: color,
  },
  { _id: false }
);

const DEFAULT_THEME = Object.freeze({
  bg: '#ffffff',
  bgOverlay: '#ffffff',
  cardBg: '#ffffff',
  labelColor: '#d02241',
  buttonBg: '#d02241',
  buttonText: '#ffffff',
  buttonBorder: '#ec6c6d',
  stepCompleted: '#ec6c6d',
  stepCurrent: '#d02241',
  stepUpcoming: '#f5d6d7',
  stepTextColor: '#ffffff',
});

module.exports = { themeSchema, DEFAULT_THEME };
