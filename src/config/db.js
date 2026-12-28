const mongoose = require('mongoose');
const env = require('./env');

let memoryServer = null;

async function connectDB(overrideUri) {
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  let uri = overrideUri || env.mongoUri;

  if (!overrideUri && env.useInMemoryDb) {
    const { MongoMemoryServer } = require('mongodb-memory-server');
    memoryServer = await MongoMemoryServer.create({
      instance: {
        dbName: 'schoolconnect_india',
      },
    });
    uri = memoryServer.getUri('schoolconnect_india');
    if (!env.isTest) {
      console.log(`[DB] Using in-memory MongoDB server at ${uri}`);
    }
  }

  mongoose.set('strictQuery', true);

  await mongoose.connect(uri, {
    autoIndex: true,
    serverSelectionTimeoutMS: 10000,
  });

  if (!env.isTest) {
    console.log(`[DB] Connected to MongoDB (${mongoose.connection.name})`);
  }

  return mongoose.connection;
}

async function ensureAllIndexes() {
  const models = Object.values(mongoose.models);
  await Promise.allSettled(models.map((m) => m.createIndexes()));
}

async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  if (memoryServer) {
    await memoryServer.stop();
    memoryServer = null;
  }
}

module.exports = { connectDB, disconnectDB, ensureAllIndexes };
