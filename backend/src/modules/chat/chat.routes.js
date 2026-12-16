import { Router } from 'express';
import { optionalAuth, requireMeetingAccess } from '../../middleware/auth.js';
import * as chatService from './chat.service.js';

const router = Router({ mergeParams: true });

router.get('/', optionalAuth, requireMeetingAccess(), chatService.getChatHistory);
router.post('/', optionalAuth, requireMeetingAccess(), chatService.postChatMessage);

export default router;
