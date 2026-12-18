import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import * as usersController from './users.controller.js';
import {
  deleteAccountSchema,
  updatePreferencesSchema,
  updateProfileSchema,
} from './users.validator.js';

const router = Router();

router.use(requireAuth);

router.patch('/profile', validate(updateProfileSchema), usersController.updateProfile);
router.patch('/preferences', validate(updatePreferencesSchema), usersController.updatePreferences);
router.get('/notifications', usersController.getNotifications);
router.patch('/notifications/read-all', usersController.markAllNotificationsRead);
router.patch('/notifications/:id/read', usersController.markNotificationRead);
router.delete('/notifications/:id', usersController.deleteNotification);
router.delete('/notifications', usersController.clearNotifications);
router.delete('/account', validate(deleteAccountSchema), usersController.deleteAccount);

export default router;
