const mongoose = require('mongoose');
const env = require('./env');

/**
 * Connects to MongoDB via Mongoose ODM.
 * @param {string} [uriOverride] Optional connection string override for tests.
 */
async function connectDB(uriOverride) {
  const uri = uriOverride || env.MONGODB_URI;
  mongoose.set('strictQuery', true);

  const conn = await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 8000,
  });

  if (env.NODE_ENV !== 'test') {
    console.log(`[DB] Connected to MongoDB: ${conn.connection.host}/${conn.connection.name}`);
  }

  return conn;
}

module.exports = connectDB;
