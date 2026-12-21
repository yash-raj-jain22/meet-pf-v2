import express, { Router } from 'express';
import { optionalAuth, requireAuth, requireMeetingAccess } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import * as meetingsController from './meetings.controller.js';
import {
  createMeetingSchema,
  joinMeetingSchema,
  updateControlsSchema,
} from './meetings.validator.js';

const router = Router();

router.get('/history', requireAuth, meetingsController.getMeetingHistory);
router.get('/:code/summary', requireAuth, meetingsController.getMeetingSummary);
router.post('/:code/archive', requireAuth, meetingsController.archiveMeeting);
router.delete('/:code', requireAuth, meetingsController.deleteMeetingRecord);
router.post('/', requireAuth, validate(createMeetingSchema), meetingsController.createMeeting);
router.get('/lookup/:code', optionalAuth, meetingsController.lookupMeeting);
router.post('/:code/join', optionalAuth, validate(joinMeetingSchema), meetingsController.joinMeeting);

router.post(
  '/:code/token',
  optionalAuth,
  requireMeetingAccess(),
  meetingsController.refreshMeetingToken
);
router.get(
  '/:code/state',
  optionalAuth,
  requireMeetingAccess({ allowWaiting: true }),
  meetingsController.getMeetingState
);
router.post(
  '/:code/leave',
  optionalAuth,
  requireMeetingAccess({ allowWaiting: true }),
  meetingsController.leaveMeeting
);
router.post(
  '/:code/heartbeat',
  optionalAuth,
  requireMeetingAccess({ allowWaiting: true }),
  meetingsController.heartbeat
);
router.post(
  '/:code/beacon-leave',
  express.text({ type: 'text/plain', limit: '16kb' }),
  optionalAuth,
  meetingsController.beaconLeave
);
router.post(
  '/:code/end',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  meetingsController.endMeeting
);
router.patch(
  '/:code/controls',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  validate(updateControlsSchema),
  meetingsController.updateControls
);
router.get(
  '/:code/audit',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  meetingsController.getAuditEvents
);
router.post(
  '/:code/support/respond',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  meetingsController.respondObserverRequest
);
router.post(
  '/:code/report',
  optionalAuth,
  meetingsController.reportMeeting
);

export default router;
