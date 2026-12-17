require('dotenv').config();
const mongoose = require('mongoose');
const app = require('./api/server');
const { createEmailWorker } = require('./services/emailWorker');

const PORT = process.env.PORT || 5001;

async function start() {
  if (!process.env.MONGO_URI) {
    console.error('MONGO_URI nije postavljen (vidi .env.example)');
    process.exit(1);
  }
  const secret = process.env.JWT_SECRET || '';
  if (!secret) {
    console.error('JWT_SECRET nije postavljen (vidi .env.example). Server se ne pokreće.');
    process.exit(1);
  }
  if (secret.length < 32) {
    if (process.env.NODE_ENV === 'production') {
      console.error('JWT_SECRET je prekratak: u produkciji mora imati najmanje 32 znaka. Server se ne pokreće.');
      process.exit(1);
    }
    console.warn('UPOZORENJE: JWT_SECRET je kraći od 32 znaka. U produkciji (NODE_ENV=production) server se s njim neće pokrenuti.');
  }
  try {
    await mongoose.connect(process.env.MONGO_URI);
    console.log('Povezano na MongoDB');
  } catch (err) {
    console.error('Greška prilikom povezivanja na MongoDB:', err.message);
    process.exit(1);
  }
  const server = app.listen(PORT, () => console.log(`Server radi na portu ${PORT}`));

  const emailWorker = createEmailWorker();
  emailWorker.start();

  const shutdown = () =>
    server.close(() =>
      emailWorker
        .stop()
        .then(() => mongoose.disconnect())
        .finally(() => process.exit(0))
    );
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

start();
