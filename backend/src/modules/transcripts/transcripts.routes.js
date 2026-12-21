import { Router } from 'express';
import { z } from 'zod';
import { JOB_TYPE } from '../../constants/index.js';
import { Meeting, Transcript } from '../../database/models/index.js';
import { optionalAuth, requireAuth, requireMeetingAccess } from '../../middleware/auth.js';
import { aiRateLimiter } from '../../middleware/rateLimit.js';
import { validate } from '../../middleware/validate.js';
import { answerTranscriptQuestion } from '../../services/aiSummaryService.js';
import { enqueueJob } from '../../services/jobQueueService.js';
import { ApiError } from '../../utils/ApiError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { normalizeMeetingCode } from '../../utils/meetingCode.js';

const askSchema = z.object({
  question: z.string().trim().min(2).max(500),
});

const retentionSchema = z.object({
  retentionDays: z.number().int().min(1).max(730),
});

export const meetingTranscriptRouter = Router({ mergeParams: true });

meetingTranscriptRouter.get(
  '/',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const code = normalizeMeetingCode(req.params.code);
    const meeting = await Meeting.findOne({ meetingCode: code });
    if (!meeting) throw ApiError.notFound('Meeting not found');

    const isHost =
      req.user &&
      (String(meeting.hostId) === String(req.user._id) ||
        meeting.coHostIds.some((id) => String(id) === String(req.user._id)));

    if (!isHost) {
      await new Promise((resolve, reject) => {
        requireMeetingAccess()(req, res, (err) => (err ? reject(err) : resolve()));
      });
    }

    const transcript = await Transcript.findOne({ meetingId: meeting._id });
    const search = String(req.query.q || '').trim().toLowerCase();
    const segments = (transcript?.segments || []).filter((s) =>
      search
        ? s.text.toLowerCase().includes(search) || s.speakerName.toLowerCase().includes(search)
        : true
    );

    res.json({
      ok: true,
      data: {
        transcript: transcript
          ? {
              ...transcript.toObject(),
              segments,
            }
          : null,
      },
    });
  })
);

meetingTranscriptRouter.get(
  '/export',
  requireAuth,
  asyncHandler(async (req, res) => {
    const code = normalizeMeetingCode(req.params.code);
    const meeting = await Meeting.findOne({ meetingCode: code });
    if (!meeting) throw ApiError.notFound('Meeting not found');

    const transcript = await Transcript.findOne({ meetingId: meeting._id });
    if (!transcript) throw ApiError.notFound('No transcript available for this meeting');

    const format = String(req.query.format || 'txt').toLowerCase();
    if (format === 'json') {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="${code}-transcript.json"`);
      return res.send(JSON.stringify(transcript, null, 2));
    }

    if (format === 'srt') {
      const srt = transcript.segments
        .map((s, idx) => {
          const start = formatSrtTime(s.relativeSec);
          const end = formatSrtTime((s.relativeSec || 0) + 4);
          return `${idx + 1}\n${start} --> ${end}\n${s.speakerName}: ${s.text}\n`;
        })
        .join('\n');
      res.setHeader('Content-Type', 'application/x-subrip');
      res.setHeader('Content-Disposition', `attachment; filename="${code}-transcript.srt"`);
      return res.send(srt);
    }

    const txt = transcript.segments
      .map((s) => {
        const mm = String(Math.floor((s.relativeSec || 0) / 60)).padStart(2, '0');
        const ss = String(Math.floor((s.relativeSec || 0) % 60)).padStart(2, '0');
        return `[${mm}:${ss}] ${s.speakerName}: ${s.text}`;
      })
      .join('\n');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${code}-transcript.txt"`);
    return res.send(txt);
  })
);

meetingTranscriptRouter.patch(
  '/retention',
  requireAuth,
  validate(retentionSchema),
  asyncHandler(async (req, res) => {
    const code = normalizeMeetingCode(req.params.code);
    const meeting = await Meeting.findOne({ meetingCode: code, hostId: req.user._id });
    if (!meeting) throw ApiError.forbidden('Only the host can update transcript retention');

    const expiresAt = new Date(Date.now() + req.body.retentionDays * 24 * 60 * 60 * 1000);
    const transcript = await Transcript.findOneAndUpdate(
      { meetingId: meeting._id },
      { $set: { retentionDays: req.body.retentionDays, expiresAt } },
      { new: true }
    );
    res.json({ ok: true, data: { transcript } });
  })
);

export const meetingAiRouter = Router({ mergeParams: true });

meetingAiRouter.post(
  '/summary',
  requireAuth,
  aiRateLimiter,
  asyncHandler(async (req, res) => {
    const code = normalizeMeetingCode(req.params.code);
    const meeting = await Meeting.findOne({ meetingCode: code });
    if (!meeting) throw ApiError.notFound('Meeting not found');

    const transcript = await Transcript.findOne({ meetingId: meeting._id });
    if (!transcript || !transcript.segments.length) {
      throw ApiError.badRequest('No transcript segments recorded yet to summarize');
    }

    transcript.aiSummary.status = 'queued';
    await transcript.save();

    await enqueueJob({
      type: JOB_TYPE.GENERATE_AI_SUMMARY,
      payload: { meetingId: String(meeting._id), userId: String(req.user._id) },
    });

    res.json({ ok: true, data: { status: 'queued' } });
  })
);

meetingAiRouter.post(
  '/ask',
  requireAuth,
  aiRateLimiter,
  validate(askSchema),
  asyncHandler(async (req, res) => {
    const code = normalizeMeetingCode(req.params.code);
    const meeting = await Meeting.findOne({ meetingCode: code });
    if (!meeting) throw ApiError.notFound('Meeting not found');

    const transcript = await Transcript.findOne({ meetingId: meeting._id });
    const result = await answerTranscriptQuestion({
      title: meeting.title,
      segments: transcript?.segments || [],
      question: req.body.question,
      userId: req.user._id,
      meetingId: meeting._id,
    });

    res.json({ ok: true, data: result });
  })
);

function formatSrtTime(totalSec = 0) {
  const sec = Math.max(0, Number(totalSec));
  const h = String(Math.floor(sec / 3600)).padStart(2, '0');
  const m = String(Math.floor((sec % 3600) / 60)).padStart(2, '0');
  const s = String(Math.floor(sec % 60)).padStart(2, '0');
  return `${h}:${m}:${s},000`;
}
