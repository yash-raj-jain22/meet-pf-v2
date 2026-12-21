import mongoose from 'mongoose';
import { logger } from '../config/logger.js';
import { runOwnerControlMigrations } from './migrations/ownerMigration.js';

export async function connectDatabase(uri) {
  if (!uri) {
    throw new Error('MONGODB_URI is not configured. Please set it in backend/.env');
  }
  mongoose.set('strictQuery', true);

  mongoose.connection.on('error', (err) => {
    logger.error({ err }, 'MongoDB connection error');
  });

  mongoose.connection.on('disconnected', () => {
    logger.warn('MongoDB disconnected');
  });

  await mongoose.connect(uri, {
    maxPoolSize: 20,
    serverSelectionTimeoutMS: 10000,
    socketTimeoutMS: 45000,
  });

  await runOwnerControlMigrations().catch((err) => {
    logger.warn({ err: err?.message }, 'Owner migration skipped/deferred');
  });

  logger.info({ db: mongoose.connection.name }, 'Connected to MongoDB');
  return mongoose.connection;
}

export async function disconnectDatabase() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
