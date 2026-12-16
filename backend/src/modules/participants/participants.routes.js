import { Router } from 'express';
import { optionalAuth, requireMeetingAccess } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import * as ctrl from './participants.controller.js';
import {
  admitSchema,
  muteAllSchema,
  rejectSchema,
  removeSchema,
  roleSchema,
  transferHostSchema,
  updatePermissionsSchema,
} from './participants.validator.js';

const router = Router({ mergeParams: true });

router.get('/', optionalAuth, requireMeetingAccess(), ctrl.list);

router.post(
  '/waiting-room/admit',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  validate(admitSchema),
  ctrl.admit
);
router.post(
  '/waiting-room/reject',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  validate(rejectSchema),
  ctrl.reject
);
router.post(
  '/mute-all',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  validate(muteAllSchema),
  ctrl.muteAll
);
router.post(
  '/transfer-host',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  validate(transferHostSchema),
  ctrl.transferHost
);
router.post(
  '/:identity/mute',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  ctrl.muteOne
);
router.patch(
  '/:identity/permissions',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  validate(updatePermissionsSchema),
  ctrl.updatePermissions
);
router.post(
  '/:identity/role',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  validate(roleSchema),
  ctrl.updateRole
);
router.post(
  '/:identity/remove',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  validate(removeSchema),
  ctrl.removeOne
);

export default router;
