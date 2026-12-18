import http from 'http';
import express from 'express';
import { Server } from 'socket.io';
import path from 'path';
import fs from 'fs';

import app from './app';
import { UPLOADS_DIR } from './config/uploads';
import './services/legacy-focus-download.node';
import { env } from './config/env';
import { connectDB, disconnectDB } from './config/db';
import { initSockets } from './sockets';

import { startElectionDeadlineWorker, stopElectionDeadlineWorker } from './workers/election-deadline.worker';
import { startCallInvitationExpiryWorker, stopCallInvitationExpiryWorker } from './workers/call-invitation-expiry.worker';
import { startEventReminderWorker, stopEventReminderWorker } from './workers/event-reminder.worker';
import { startAcademicCalendarLifecycleWorker, stopAcademicCalendarLifecycleWorker } from './workers/academic-calendar-lifecycle.worker';
import { startAcademicCampaignReconciliationWorker, stopAcademicCampaignReconciliationWorker } from './workers/academic-campaign-reconciliation.worker';
import { startAcademicCampaignDeliveryWorker, stopAcademicCampaignDeliveryWorker } from './workers/academic-campaign-delivery.worker';
import { startMessageAttachmentCleanupWorker, stopMessageAttachmentCleanupWorker } from './workers/message-attachment-cleanup.worker';

// Keep filesystem initialization exclusively in the Node server entry point.
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
app.use('/uploads', express.static(UPLOADS_DIR));

let httpServer: http.Server | null = null;
let io: Server | null = null;
let shutdownPromise: Promise<void> | null = null;
let databaseConnectPromise: Promise<void> | null = null;
let shuttingDown = false;

async function startServer(): Promise<void> {
  databaseConnectPromise = connectDB();
  await databaseConnectPromise;

  if (shuttingDown) return;

  httpServer = http.createServer(app);

  io = new Server(httpServer, {
    cors: {
      origin: '*',
      methods: ['GET', 'POST'],
    },
  });

  app.set('io', io);
  initSockets(io);

  await new Promise<void>((resolve, reject) => {
    const server = httpServer!;

    const onError = (error: Error): void => {
      server.removeListener('listening', onListening);
      reject(error);
    };

    const onListening = (): void => {
      server.removeListener('error', onError);
      resolve();
    };

    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(env.PORT, '0.0.0.0');
  });

  if (shuttingDown) return;

  console.log(`[Server] Running on port ${env.PORT} in ${env.NODE_ENV} mode`);

  startElectionDeadlineWorker();
  startCallInvitationExpiryWorker();
  startEventReminderWorker();
  startAcademicCalendarLifecycleWorker();
  startAcademicCampaignReconciliationWorker();
  startAcademicCampaignDeliveryWorker();
  startMessageAttachmentCleanupWorker();
}

async function shutdown(signal: string): Promise<void> {
  if (shutdownPromise) return shutdownPromise;

  shuttingDown = true;
  shutdownPromise = (async () => {
    console.log(`[Server] ${signal} received; beginning graceful shutdown.`);

    if (databaseConnectPromise) {
      try {
        await databaseConnectPromise;
      } catch (error) {
        console.error('[Server] Database connection did not complete during shutdown:', error);
      }
    }

    const workerStops = await Promise.allSettled([
      stopElectionDeadlineWorker(),
      stopCallInvitationExpiryWorker(),
      stopEventReminderWorker(),
      stopAcademicCalendarLifecycleWorker(),
      stopAcademicCampaignReconciliationWorker(),
      stopAcademicCampaignDeliveryWorker(),
      stopMessageAttachmentCleanupWorker(),
    ]);

    for (const result of workerStops) {
      if (result.status === 'rejected') {
        console.error('[Server] Worker shutdown failed:', result.reason);
      }
    }

    if (io) {
      await new Promise<void>((resolve) => {
        io!.close(() => resolve());
      });
      io = null;
      httpServer = null;
    } else if (httpServer?.listening) {
      await new Promise<void>((resolve) => {
        httpServer!.close(() => resolve());
      });
      httpServer = null;
    }

    await disconnectDB();
    console.log('[Server] Graceful shutdown complete.');
  })();

  return shutdownPromise;
}

process.on('SIGTERM', () => {
  void shutdown('SIGTERM').catch((error) => {
    console.error('[Server] SIGTERM shutdown failed:', error);
    process.exitCode = 1;
  });
});

process.on('SIGINT', () => {
  void shutdown('SIGINT').catch((error) => {
    console.error('[Server] SIGINT shutdown failed:', error);
    process.exitCode = 1;
  });
});

startServer().catch(async (error) => {
  console.error('[Server] Failed to start:', error);

  try {
    await shutdown('startup failure');
  } catch (shutdownError) {
    console.error('[Server] Cleanup after startup failure failed:', shutdownError);
  }

  process.exitCode = 1;
});
