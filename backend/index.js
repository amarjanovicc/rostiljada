require('dotenv').config();
const mongoose = require('mongoose');
const app = require('./api/server');

const PORT = process.env.PORT || 5001;

async function start() {
  if (!process.env.MONGO_URI) {
    console.error('MONGO_URI nije postavljen (vidi .env.example)');
    process.exit(1);
  }
  try {
    await mongoose.connect(process.env.MONGO_URI);
    console.log('Povezano na MongoDB');
  } catch (err) {
    console.error('Greška prilikom povezivanja na MongoDB:', err.message);
    process.exit(1);
  }
  const server = app.listen(PORT, () => console.log(`Server radi na portu ${PORT}`));

  const shutdown = () => server.close(() => mongoose.disconnect().finally(() => process.exit(0)));
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

start();
