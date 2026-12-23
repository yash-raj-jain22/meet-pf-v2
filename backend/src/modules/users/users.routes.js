import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { uploadRateLimiter } from '../../middleware/rateLimit.js';
import { validate } from '../../middleware/validate.js';
import * as usersController from './users.controller.js';
import {
  avatarSignatureSchema,
  deleteAccountSchema,
  saveAvatarSchema,
  updatePreferencesSchema,
  updateProfileSchema,
} from './users.validator.js';

const router = Router();

router.use(requireAuth);

router.patch('/profile', validate(updateProfileSchema), usersController.updateProfile);
router.post(
  '/avatar/signature',
  uploadRateLimiter,
  validate(avatarSignatureSchema),
  usersController.getAvatarUploadSignature
);
router.patch(
  '/avatar',
  uploadRateLimiter,
  validate(saveAvatarSchema),
  usersController.saveUploadedAvatar
);
router.delete('/avatar', usersController.removeAvatar);
router.get('/reminder-policy', usersController.getReminderPolicy);
router.patch('/preferences', validate(updatePreferencesSchema), usersController.updatePreferences);
router.get('/notifications', usersController.getNotifications);
router.patch('/notifications/read-all', usersController.markAllNotificationsRead);
router.patch('/notifications/:id/read', usersController.markNotificationRead);
router.delete('/notifications/:id', usersController.deleteNotification);
router.delete('/notifications', usersController.clearNotifications);
router.delete('/account', validate(deleteAccountSchema), usersController.deleteAccount);

export default router;
