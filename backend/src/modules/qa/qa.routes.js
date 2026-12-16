import { Router } from 'express';
import { z } from 'zod';
import { Question } from '../../database/models/index.js';
import { optionalAuth, requireMeetingAccess } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { ApiError } from '../../utils/ApiError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { emitToMeeting, emitToModerators } from '../../socket/emitter.js';

const createQuestionSchema = z.object({
  text: z.string().trim().min(2).max(1000),
});

const moderateQuestionSchema = z.object({
  status: z.enum(['approved', 'answered', 'deleted']).optional(),
  answerText: z.string().trim().max(2000).optional(),
});

const router = Router({ mergeParams: true });

router.get(
  '/',
  optionalAuth,
  requireMeetingAccess(),
  asyncHandler(async (req, res) => {
    const filter = {
      meetingId: req.meeting._id,
      status: req.isModerator ? { $ne: 'deleted' } : { $in: ['approved', 'answered'] },
    };
    const questions = await Question.find(filter).sort({ upvoteCount: -1, createdAt: 1 });
    res.json({ ok: true, data: { questions } });
  })
);

router.post(
  '/',
  optionalAuth,
  requireMeetingAccess(),
  validate(createQuestionSchema),
  asyncHandler(async (req, res) => {
    if (!req.meeting.activitiesPolicy.qaEnabled && !req.isModerator) {
      throw ApiError.forbidden('Q&A is currently disabled by the host', 'QA_DISABLED');
    }

    const needsModeration =
      req.meeting.activitiesPolicy.qaModerationEnabled && !req.isModerator;

    const question = await Question.create({
      meetingId: req.meeting._id,
      authorIdentity: req.participant.participantIdentity,
      authorName: req.participant.displayName,
      text: req.body.text,
      status: needsModeration ? 'pending' : 'approved',
    });

    if (needsModeration) {
      emitToModerators(req.meeting.meetingCode, 'qa:submitted', { question });
    } else {
      emitToMeeting(req.meeting.meetingCode, 'qa:submitted', { question });
    }

    res.status(201).json({ ok: true, data: { question } });
  })
);

router.post(
  '/:qid/upvote',
  optionalAuth,
  requireMeetingAccess(),
  asyncHandler(async (req, res) => {
    const q = await Question.findOne({ _id: req.params.qid, meetingId: req.meeting._id });
    if (!q || q.status === 'deleted') throw ApiError.notFound('Question not found');

    const identity = req.participant.participantIdentity;
    const idx = q.upvoterIdentities.indexOf(identity);
    if (idx === -1) {
      q.upvoterIdentities.push(identity);
    } else {
      q.upvoterIdentities.splice(idx, 1);
    }
    q.upvoteCount = q.upvoterIdentities.length;
    await q.save();

    emitToMeeting(req.meeting.meetingCode, 'qa:updated', { question: q });
    res.json({ ok: true, data: { question: q } });
  })
);

router.patch(
  '/:qid',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  validate(moderateQuestionSchema),
  asyncHandler(async (req, res) => {
    const q = await Question.findOne({ _id: req.params.qid, meetingId: req.meeting._id });
    if (!q) throw ApiError.notFound('Question not found');

    if (req.body.status) q.status = req.body.status;
    if (req.body.answerText !== undefined) {
      q.answerText = req.body.answerText;
      q.answeredByName = req.participant?.displayName || req.user?.name || 'Host';
      q.answeredAt = new Date();
      if (!req.body.status) q.status = 'answered';
    }
    await q.save();

    if (q.status === 'deleted') {
      emitToMeeting(req.meeting.meetingCode, 'qa:deleted', { questionId: q._id });
    } else {
      emitToMeeting(req.meeting.meetingCode, 'qa:updated', { question: q });
    }
    res.json({ ok: true, data: { question: q } });
  })
);

router.delete(
  '/:qid',
  optionalAuth,
  requireMeetingAccess(),
  asyncHandler(async (req, res) => {
    const q = await Question.findOne({ _id: req.params.qid, meetingId: req.meeting._id });
    if (!q) throw ApiError.notFound('Question not found');

    const isAuthor = q.authorIdentity === req.participant?.participantIdentity;
    if (!req.isModerator && !isAuthor) {
      throw ApiError.forbidden('You can only delete your own question');
    }

    q.status = 'deleted';
    await q.save();
    emitToMeeting(req.meeting.meetingCode, 'qa:deleted', { questionId: q._id });
    res.json({ ok: true, data: { deleted: true } });
  })
);

export default router;
