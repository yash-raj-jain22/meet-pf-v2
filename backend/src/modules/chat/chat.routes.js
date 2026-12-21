import { Router } from 'express';
import { optionalAuth, requireMeetingAccess } from '../../middleware/auth.js';
import { chatRateLimiter } from '../../middleware/rateLimit.js';
import * as chatService from './chat.service.js';

const router = Router({ mergeParams: true });

router.get('/', optionalAuth, requireMeetingAccess(), chatService.getChatHistory);
router.post('/', optionalAuth, chatRateLimiter, requireMeetingAccess(), chatService.postChatMessage);

export default router;
