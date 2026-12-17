const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const models = require('../models');

let server;

// Testovi rade isključivo na privremenoj bazi u memoriji, nikad na MONGO_URI iz .env.
async function startDb() {
  server = await MongoMemoryServer.create();
  await mongoose.connect(server.getUri(), { dbName: 'test', maxPoolSize: 50 });
}

async function stopDb() {
  await mongoose.disconnect();
  if (server) await server.stop();
}

async function resetDb() {
  await mongoose.connection.dropDatabase();
  for (const model of Object.values(models)) await model.createIndexes();
}

async function fixture({ maxTimovi = 16, maxClanovi = 4 } = {}) {
  const { Organization, Event, Day, Sport } = models;
  const org = await Organization.create({ naziv: 'Test org', slug: 'test-org' });
  const event = await Event.create({ organization: org._id, naziv: 'Test event', slug: 'test-event', status: 'active' });
  const day = await Day.create({ event: event._id, naziv: 'Dan 1' });
  const sport = await Sport.create({ event: event._id, day: day._id, naziv: 'Košarka', maxClanovi, maxTimovi });
  return { org, event, day, sport };
}

module.exports = { startDb, stopDb, resetDb, fixture };
