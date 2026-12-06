const mongoose = require('mongoose');

async function connectDB() {
  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/jgm_fieldforce';
  mongoose.set('strictQuery', true);

  mongoose.connection.on('connected', () => {
    const dbName = mongoose.connection.name || '(unknown)';
    console.log(`[MongoDB] Connected successfully (db: ${dbName})`);
    if (dbName === 'test') {
      console.warn(
        '[MongoDB] WARNING: Connected to default "test" database. Append /jgm_fieldforce to MONGODB_URI in production.'
      );
    }
  });

  mongoose.connection.on('error', (err) => {
    console.error('[MongoDB] Connection error:', err.message);
  });

  mongoose.connection.on('disconnected', () => {
    console.warn('[MongoDB] Disconnected');
  });

  await mongoose.connect(uri, {
    maxPoolSize: Number(process.env.MONGO_MAX_POOL_SIZE) || 8,
    minPoolSize: 1,
    maxIdleTimeMS: 60000,
    serverSelectionTimeoutMS: 10000,
    socketTimeoutMS: 45000,
    compressors: ['zlib'],
  });

  if (process.env.NODE_ENV === 'production' && mongoose.connection.name === 'test') {
    await mongoose.connection.close();
    throw new Error(
      'Refusing to run in production against the default "test" database. Set /jgm_fieldforce in MONGODB_URI.'
    );
  }

  return mongoose.connection;
}

module.exports = { connectDB };
