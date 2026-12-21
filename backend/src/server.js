import http from 'http';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { connectDatabase, disconnectDatabase } from './database/connect.js';
import { createApp } from './app.js';
import { initSocketServer } from './socket/index.js';
import { startPresenceSweeperLoop } from './services/presenceService.js';
import { startEmbeddedWorkerLoop } from './workers/jobRunner.js';

async function bootstrap() {
  if (env.mongoUri) {
    await connectDatabase(env.mongoUri);
  } else {
    logger.warn(
      'MONGODB_URI is empty — server will fail database operations until configured in backend/.env'
    );
  }

  const app = createApp();
  const httpServer = http.createServer(app);
  const io = initSocketServer(httpServer);

  let stopWorker = null;
  let stopPresenceSweeper = null;
  if (env.worker.runEmbedded && env.mongoUri) {
    stopWorker = startEmbeddedWorkerLoop();
    logger.info('Embedded MongoDB background job worker active');
  }
  if (env.mongoUri) {
    stopPresenceSweeper = startPresenceSweeperLoop();
  }

  httpServer.listen(env.port, () => {
    logger.info({ port: env.port, env: env.nodeEnv }, 'Meridian API & Socket server listening');
  });

  const shutdown = async () => {
    logger.info('Graceful shutdown initiated...');
    if (stopWorker) await stopWorker();
    if (stopPresenceSweeper) stopPresenceSweeper();
    io.close();
    httpServer.close(async () => {
      await disconnectDatabase();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  logger.fatal({ err }, 'Failed to start Meridian backend');
  process.exit(1);
});
