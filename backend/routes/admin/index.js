const express = require('express');
const { authenticate } = require('../../middleware/authenticate');

// Sve admin rute traže token (docs/API.md, 6). Uloge i doseg provjerava svaka ruta.
const router = express.Router();
router.use(authenticate);
router.use(require('./organizations'));
router.use(require('./users'));
router.use(require('./events'));
router.use(require('./teams'));

module.exports = router;
