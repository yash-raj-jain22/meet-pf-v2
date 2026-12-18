import { Router } from 'express';
import { z } from 'zod';
import { Meeting, MeetingNote, MeetingParticipant } from '../../database/models/index.js';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { ApiError } from '../../utils/ApiError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { normalizeMeetingCode } from '../../utils/meetingCode.js';

const upsertNoteSchema = z.object({
  title: z.string().trim().max(140).optional().default(''),
  content: z.string().max(20000).optional().default(''),
});

async function resolveAccessibleMeeting(rawCode, userId) {
  const code = normalizeMeetingCode(rawCode);
  const meeting = await Meeting.findOne({ meetingCode: code }).sort({ createdAt: -1 });
  if (!meeting) throw ApiError.notFound('Meeting not found');

  const isHost =
    String(meeting.hostId) === String(userId) ||
    meeting.coHostIds.some((id) => String(id) === String(userId));
  const participated = await MeetingParticipant.exists({
    meetingId: meeting._id,
    userId,
  });

  if (!isHost && !participated) {
    throw ApiError.forbidden('You do not have access to notes for this meeting');
  }

  return meeting;
}

const router = Router({ mergeParams: true });
router.use(requireAuth);

// GET /api/v1/meetings/:code/notes — strictly returns ONLY req.user's private note
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const meeting = await resolveAccessibleMeeting(req.params.code, req.user._id);
    const note = await MeetingNote.findOne({
      meetingId: meeting._id,
      userId: req.user._id,
    });
    res.json({ ok: true, data: { note } });
  })
);

// PUT /api/v1/meetings/:code/notes — autosave or update req.user's private note
router.put(
  '/',
  validate(upsertNoteSchema),
  asyncHandler(async (req, res) => {
    const meeting = await resolveAccessibleMeeting(req.params.code, req.user._id);
    const note = await MeetingNote.findOneAndUpdate(
      { meetingId: meeting._id, userId: req.user._id },
      {
        $set: {
          title: req.body.title ?? '',
          content: req.body.content ?? '',
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.json({ ok: true, data: { note } });
  })
);

// DELETE /api/v1/meetings/:code/notes — remove req.user's private note
router.delete(
  '/',
  asyncHandler(async (req, res) => {
    const meeting = await resolveAccessibleMeeting(req.params.code, req.user._id);
    await MeetingNote.findOneAndDelete({
      meetingId: meeting._id,
      userId: req.user._id,
    });
    res.json({ ok: true, data: { deleted: true } });
  })
);

export default router;
