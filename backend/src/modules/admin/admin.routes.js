import { Router } from 'express';
import { requireOwner } from '../../middleware/auth.js';
import { adminRateLimiter } from '../../middleware/rateLimit.js';
import { validate } from '../../middleware/validate.js';
import * as ctrl from './admin.controller.js';
import {
  createLegalRevisionSchema,
  legalSettingsSchema,
  updateLegalRevisionSchema,
  updateUserStatusSchema,
} from './admin.validator.js';

const router = Router();

router.use(adminRateLimiter);
router.use(...requireOwner);

router.get('/overview', ctrl.overview);
router.get('/health', ctrl.systemHealth);

router.get('/users', ctrl.listUsers);
router.get('/users/:id', ctrl.getUserDetails);
router.patch('/users/:id/status', validate(updateUserStatusSchema), ctrl.updateUserStatus);
router.post('/users/:id/revoke-sessions', ctrl.revokeUserSessions);

router.get('/meetings', ctrl.listMeetings);
router.get('/meetings/:id', ctrl.getMeetingDetails);
router.delete('/meetings/:id', ctrl.deleteMeeting);

router.get('/recordings', ctrl.listRecordings);
router.get('/recordings/:id/download', ctrl.getRecordingDownload);
router.delete('/recordings/:id', ctrl.deleteRecording);

router.get('/files', ctrl.listFiles);
router.delete('/files/:id', ctrl.deleteFile);

router.get('/legal/overview', ctrl.legalOverview);
router.patch('/legal/settings', validate(legalSettingsSchema), ctrl.updateLegalSettings);
router.post(
  '/legal/documents/:slug/revisions',
  validate(createLegalRevisionSchema),
  ctrl.createLegalRevision
);
router.patch('/legal/revisions/:id', validate(updateLegalRevisionSchema), ctrl.updateLegalRevision);
router.post('/legal/revisions/:id/publish', ctrl.publishLegalRevision);
router.post('/legal/revisions/:id/unpublish', ctrl.unpublishLegalRevision);
router.get('/legal/acceptances', ctrl.listLegalAcceptances);

export default router;
