import { Router } from 'express';
import { z } from 'zod';
import { Poll, PollResponse } from '../../database/models/index.js';
import { optionalAuth, requireMeetingAccess } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { ApiError } from '../../utils/ApiError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { randomToken } from '../../utils/crypto.js';
import { emitToMeeting } from '../../socket/emitter.js';

const createPollSchema = z.object({
  question: z.string().trim().min(2).max(300),
  type: z.enum(['single', 'multiple']).default('single'),
  options: z.array(z.string().trim().min(1).max(200)).min(2).max(10),
  isAnonymous: z.boolean().default(false),
  showResultsMode: z.enum(['live', 'after_close']).default('live'),
  status: z.enum(['draft', 'live']).default('live'),
  durationSec: z.number().int().min(10).max(86400).nullable().optional(),
});

const votePollSchema = z.object({
  optionIds: z.array(z.string().min(1)).min(1),
});

const updatePollSchema = z.object({
  status: z.enum(['live', 'paused', 'closed']),
});

function serializePollForViewer(poll, isModerator, myVotes = []) {
  const hideResults = poll.showResultsMode === 'after_close' && poll.status !== 'closed' && !isModerator;
  const obj = poll.toObject ? poll.toObject() : poll;
  return {
    ...obj,
    options: hideResults
      ? obj.options.map((o) => ({ id: o.id, label: o.label, votesCount: null }))
      : obj.options,
    mySelectedOptionIds: myVotes,
  };
}

const router = Router({ mergeParams: true });

router.get(
  '/',
  optionalAuth,
  requireMeetingAccess(),
  asyncHandler(async (req, res) => {
    const polls = await Poll.find({ meetingId: req.meeting._id }).sort({ createdAt: -1 });
    const myIdentity = req.participant?.participantIdentity;
    const responses = myIdentity
      ? await PollResponse.find({ meetingId: req.meeting._id, voterIdentity: myIdentity })
      : [];
    const voteMap = new Map(responses.map((r) => [String(r.pollId), r.selectedOptionIds]));

    res.json({
      ok: true,
      data: {
        polls: polls.map((p) =>
          serializePollForViewer(p, req.isModerator, voteMap.get(String(p._id)) || [])
        ),
      },
    });
  })
);

router.post(
  '/',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  validate(createPollSchema),
  asyncHandler(async (req, res) => {
    const { question, type, options, isAnonymous, showResultsMode, status, durationSec } = req.body;
    const closesAt =
      status === 'live' && durationSec ? new Date(Date.now() + durationSec * 1000) : null;

    const poll = await Poll.create({
      meetingId: req.meeting._id,
      createdByIdentity: req.participant?.participantIdentity || `user:${req.user._id}`,
      createdByName: req.participant?.displayName || req.user?.name || 'Host',
      question,
      type,
      options: options.map((label) => ({
        id: randomToken(4),
        label,
        votesCount: 0,
      })),
      isAnonymous,
      showResultsMode,
      status,
      durationSec: durationSec || null,
      closesAt,
    });

    emitToMeeting(req.meeting.meetingCode, 'poll:created', {
      poll: serializePollForViewer(poll, false, []),
    });

    res.status(201).json({
      ok: true,
      data: { poll: serializePollForViewer(poll, true, []) },
    });
  })
);

router.post(
  '/:pollId/vote',
  optionalAuth,
  requireMeetingAccess(),
  validate(votePollSchema),
  asyncHandler(async (req, res) => {
    const poll = await Poll.findOne({ _id: req.params.pollId, meetingId: req.meeting._id });
    if (!poll) throw ApiError.notFound('Poll not found');

    if (poll.closesAt && poll.closesAt <= new Date() && poll.status === 'live') {
      poll.status = 'closed';
      await poll.save();
    }

    if (poll.status !== 'live') {
      throw ApiError.badRequest('This poll is not currently accepting votes', 'POLL_NOT_LIVE');
    }

    const validIds = new Set(poll.options.map((o) => o.id));
    const uniqueSelections = [...new Set(req.body.optionIds)].filter((id) => validIds.has(id));
    if (!uniqueSelections.length) {
      throw ApiError.badRequest('Select at least one valid option');
    }
    if (poll.type === 'single' && uniqueSelections.length > 1) {
      throw ApiError.badRequest('Only one option allowed on single-choice polls');
    }

    const voterIdentity = req.participant.participantIdentity;
    const existing = await PollResponse.findOne({ pollId: poll._id, voterIdentity });
    if (existing) {
      throw ApiError.conflict('You have already voted on this poll', 'ALREADY_VOTED');
    }

    await PollResponse.create({
      pollId: poll._id,
      meetingId: req.meeting._id,
      voterIdentity,
      voterName: poll.isAnonymous ? '' : req.participant.displayName,
      selectedOptionIds: uniqueSelections,
    });

    for (const opt of poll.options) {
      if (uniqueSelections.includes(opt.id)) {
        opt.votesCount += 1;
      }
    }
    poll.totalVotes += 1;
    await poll.save();

    emitToMeeting(req.meeting.meetingCode, 'poll:updated', {
      poll: serializePollForViewer(poll, false, []),
    });

    res.json({
      ok: true,
      data: { poll: serializePollForViewer(poll, req.isModerator, uniqueSelections) },
    });
  })
);

router.patch(
  '/:pollId',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  validate(updatePollSchema),
  asyncHandler(async (req, res) => {
    const poll = await Poll.findOne({ _id: req.params.pollId, meetingId: req.meeting._id });
    if (!poll) throw ApiError.notFound('Poll not found');

    poll.status = req.body.status;
    if (req.body.status === 'live' && poll.durationSec && !poll.closesAt) {
      poll.closesAt = new Date(Date.now() + poll.durationSec * 1000);
    }
    await poll.save();

    emitToMeeting(req.meeting.meetingCode, 'poll:updated', {
      poll: serializePollForViewer(poll, false, []),
    });

    res.json({
      ok: true,
      data: { poll: serializePollForViewer(poll, true, []) },
    });
  })
);

router.get(
  '/:pollId/export',
  optionalAuth,
  requireMeetingAccess({ hostOnly: true }),
  asyncHandler(async (req, res) => {
    const poll = await Poll.findOne({ _id: req.params.pollId, meetingId: req.meeting._id });
    if (!poll) throw ApiError.notFound('Poll not found');
    const responses = await PollResponse.find({ pollId: poll._id });

    if (req.query.format === 'csv') {
      const header = 'Option,Votes,Percentage\n';
      const rows = poll.options
        .map((o) => {
          const pct = poll.totalVotes ? Math.round((o.votesCount / poll.totalVotes) * 100) : 0;
          return `"${o.label.replace(/"/g, '""')}",${o.votesCount},${pct}%`;
        })
        .join('\n');
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="poll-${poll._id}.csv"`);
      return res.send(header + rows);
    }

    return res.json({
      ok: true,
      data: {
        poll,
        responses: poll.isAnonymous ? [] : responses,
      },
    });
  })
);

export default router;
