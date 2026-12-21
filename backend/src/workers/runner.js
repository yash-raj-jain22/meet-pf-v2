import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { connectDatabase, disconnectDatabase } from '../database/connect.js';
import { startEmbeddedWorkerLoop } from './jobRunner.js';

async function main() {
  await connectDatabase(env.mongoUri);
  logger.info({ pollIntervalMs: env.worker.pollIntervalMs }, 'Meridian standalone worker started');

  const stop = startEmbeddedWorkerLoop();

  const shutdown = async () => {
    logger.info('Shutting down Meridian worker cleanly (waiting for active jobs)...');
    await stop();
    await disconnectDatabase();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  logger.fatal({ err }, 'Standalone worker crashed');
  process.exit(1);
});
