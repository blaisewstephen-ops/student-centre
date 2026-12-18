import mongoose from 'mongoose';
import { env } from './env';

let connectionPromise: Promise<typeof mongoose> | null = null;

mongoose.connection.on('error', (err) => {
  console.error('[DB] MongoDB connection error:', err);
});

mongoose.connection.on('disconnected', () => {
  console.warn('[DB] MongoDB disconnected');
});

export async function connectDB(): Promise<void> {
  mongoose.set('strictQuery', true);

  if (mongoose.connection.readyState === 1) {
    return;
  }

  if (mongoose.connection.readyState === 2) {
    await mongoose.connection.asPromise();
    return;
  }

  if (mongoose.connection.readyState === 3) {
    await mongoose.disconnect();
  }

  if (!connectionPromise) {
    connectionPromise = mongoose.connect(env.MONGO_URI)
      .then(() => {
        console.log('[DB] MongoDB connected successfully');
        return mongoose;
      })
      .catch((error) => {
        console.error('[DB] MongoDB connection failed:', error);
        throw error;
      })
      .finally(() => {
        connectionPromise = null;
      });
  }

  await connectionPromise;
}

export async function disconnectDB(): Promise<void> {
  if (connectionPromise) {
    try {
      await connectionPromise;
    } catch {
      // Continue cleanup after a failed connection attempt.
    }
  }

  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    console.log('[DB] MongoDB disconnected cleanly');
  }
}
