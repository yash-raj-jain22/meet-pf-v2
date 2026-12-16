import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import * as usersController from './users.controller.js';
import { updatePreferencesSchema, updateProfileSchema } from './users.validator.js';

const router = Router();

router.use(requireAuth);

router.patch('/profile', validate(updateProfileSchema), usersController.updateProfile);
router.patch('/preferences', validate(updatePreferencesSchema), usersController.updatePreferences);
router.get('/notifications', usersController.getNotifications);
router.patch('/notifications/:id/read', usersController.markNotificationRead);
router.delete('/account', usersController.deleteAccount);

export default router;
