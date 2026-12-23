import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { env, isBrevoConfigured, isCloudinaryConfigured, isEgressS3Configured, isGmailApiConfigured, isGoogleDriveConfigured, isLiveKitConfigured } from './config/env.js';
import { apiRateLimiter } from './middleware/rateLimit.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { maintenanceModeGuard } from './services/owner/securityService.js';
import { processBrevoWebhookEvents } from './services/emailService.js';
import { cleanupOldReminders, processDueReminders } from './services/reminderService.js';
import authRoutes from './modules/auth/auth.routes.js';
import usersRoutes from './modules/users/users.routes.js';
import meetingsRoutes from './modules/meetings/meetings.routes.js';
import participantsRoutes from './modules/participants/participants.routes.js';
import chatRoutes from './modules/chat/chat.routes.js';
import filesRoutes from './modules/files/files.routes.js';
import pollsRoutes from './modules/polls/polls.routes.js';
import qaRoutes from './modules/qa/qa.routes.js';
import breakoutRoomsRoutes from './modules/breakoutRooms/breakoutRooms.routes.js';
import recordingsRoutes, { handleLiveKitWebhook, recordingDownloadRouter } from './modules/recordings/recordings.routes.js';
import { meetingAiRouter, meetingTranscriptRouter } from './modules/transcripts/transcripts.routes.js';
import schedulingRoutes from './modules/scheduling/scheduling.routes.js';
import adminRoutes from './modules/admin/admin.routes.js';
import ownerRoutes from './modules/owner/owner.routes.js';
import googleDriveRoutes from './modules/integrations/googleDrive.routes.js';
import storageRoutes from './modules/integrations/storage.routes.js';
import templatesRoutes from './modules/templates/templates.routes.js';
import notesRoutes from './modules/notes/notes.routes.js';
import legalRoutes from './modules/legal/legal.routes.js';
import newsletterRoutes from './modules/newsletter/newsletter.routes.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    })
  );

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) return callback(null, true);
        const normalized = origin.replace(/\/+$/, '');
        if (env.corsOrigins.includes(normalized)) {
          return callback(null, true);
        }
        if (
          !env.isProduction &&
          /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(normalized)
        ) {
          return callback(null, true);
        }
        return callback(new Error(`Origin ${origin} not allowed by CORS`));
      },
      credentials: true,
    })
  );

  // LiveKit webhooks require raw body before JSON parsing
  app.post(
    '/api/v1/webhooks/livekit',
    express.raw({ type: ['application/webhook+json', 'application/json'], limit: '2mb' }),
    handleLiveKitWebhook
  );

  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(cookieParser());
  app.use(maintenanceModeGuard);
  app.use('/api/v1', apiRateLimiter);

  app.get('/api/v1/health', (_req, res) => {
    res.json({
      ok: true,
      data: {
        service: 'meridian-backend',
        status: 'healthy',
        dbState: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
        capabilities: {
          livekit: isLiveKitConfigured(),
          egressS3: isEgressS3Configured(),
          cloudinary: isCloudinaryConfigured(),
          googleDrive: isGoogleDriveConfigured(),
          brevo: isBrevoConfigured(),
          gmailApi: isGmailApiConfigured(),
          aiProvider: env.ai.groqApiKey
            ? 'groq'
            : env.ai.openaiApiKey
              ? 'openai'
              : env.ai.geminiApiKey
                ? 'gemini'
                : 'extractive-local',
        },
      },
    });
  });

  app.post('/api/v1/webhooks/brevo', async (req, res) => {
    try {
      const secret = env.brevo.webhookSecret;
      if (secret) {
        const provided = req.headers['x-brevo-webhook-secret'] || req.query?.token || '';
        if (provided !== secret) {
          return res.status(401).json({ ok: false, message: 'Invalid webhook secret' });
        }
      }
      const result = await processBrevoWebhookEvents(req.body);
      return res.json({ ok: true, data: result });
    } catch (err) {
      return res.status(400).json({ ok: false, message: err?.message || 'Webhook error' });
    }
  });

  // External HTTP cron trigger (wakes Render Free web service & runs due reminders safely via atomic claim locks)
  app.post('/api/v1/webhooks/cron/reminders', async (req, res) => {
    if (!env.cronSecret) {
      return res.status(503).json({
        ok: false,
        code: 'CRON_SECRET_NOT_CONFIGURED',
        message: 'CRON_SECRET must be configured on the server to use the HTTP cron trigger.',
      });
    }
    const provided = req.headers['x-cron-secret'] || req.query?.token || '';
    if (provided !== env.cronSecret) {
      return res.status(401).json({ ok: false, message: 'Invalid cron secret' });
    }
    try {
      const [sweep, cleanup] = await Promise.all([
        processDueReminders(),
        cleanupOldReminders(),
      ]);
      return res.json({ ok: true, data: { ...sweep, deletedExpired: cleanup.deletedCount } });
    } catch (err) {
      return res.status(500).json({ ok: false, message: err?.message || 'Reminder sweep failed' });
    }
  });

  app.use('/api/v1/auth', authRoutes);
  app.use('/api/v1/users', usersRoutes);
  app.use('/api/v1/meetings', meetingsRoutes);
  app.use('/api/v1/meetings/:code/participants', participantsRoutes);
  app.use('/api/v1/meetings/:code/chat', chatRoutes);
  app.use('/api/v1/meetings/:code/polls', pollsRoutes);
  app.use('/api/v1/meetings/:code/qa', qaRoutes);
  app.use('/api/v1/meetings/:code/breakouts', breakoutRoomsRoutes);
  app.use('/api/v1/meetings/:code/recordings', recordingsRoutes);
  app.use('/api/v1/meetings/:code/notes', notesRoutes);
  app.use('/api/v1/meetings/:code/transcript', meetingTranscriptRouter);
  app.use('/api/v1/meetings/:code/ai', meetingAiRouter);
  app.use('/api/v1/recordings', recordingDownloadRouter);
  app.use('/api/v1/templates', templatesRoutes);
  app.use('/api/v1/files', filesRoutes);
  app.use('/api/v1/scheduling', schedulingRoutes);
  app.use('/api/v1/integrations/google-drive', googleDriveRoutes);
  app.use('/api/v1/integrations/storage', storageRoutes);
  app.use('/api/v1/legal', legalRoutes);
  app.use('/api/v1/newsletter', newsletterRoutes);
  app.use('/api/v1/admin', adminRoutes);
  app.use('/api/v1/owner', ownerRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
