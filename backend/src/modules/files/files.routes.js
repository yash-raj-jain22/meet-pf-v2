import { Router } from 'express';
import { z } from 'zod';
import {
  ALLOWED_CHAT_MIME_TYPES,
  MAX_CHAT_ATTACHMENT_BYTES,
  MAX_RECORDING_CLIENT_BYTES,
} from '../../constants/index.js';
import { Meeting, UploadedFile } from '../../database/models/index.js';
import { optionalAuth, requireAuth, requireMeetingAccess } from '../../middleware/auth.js';
import { uploadRateLimiter } from '../../middleware/rateLimit.js';
import { validate } from '../../middleware/validate.js';
import {
  createSignedUploadParams,
  deleteCloudinaryAsset,
  getSignedAuthenticatedUrl,
  resolveCloudinaryResourceType,
} from '../../services/cloudinaryService.js';
import { ApiError } from '../../utils/ApiError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { randomToken } from '../../utils/crypto.js';
import { normalizeMeetingCode } from '../../utils/meetingCode.js';

const signUploadSchema = z.object({
  meetingCode: z.string().min(3),
  purpose: z.enum(['chat_attachment', 'recording']).default('chat_attachment'),
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(3).max(150),
  sizeBytes: z.number().int().positive(),
});

const confirmUploadSchema = z.object({
  meetingCode: z.string().min(3),
  publicId: z.string().min(1),
  resourceType: z.enum(['image', 'video', 'raw']),
  originalName: z.string().min(1).max(255),
  mimeType: z.string().min(3).max(150),
  sizeBytes: z.number().int().positive(),
  format: z.string().optional().default(''),
});

const router = Router();

router.post(
  '/sign-upload',
  optionalAuth,
  uploadRateLimiter,
  validate(signUploadSchema),
  asyncHandler(async (req, res, next) => {
    req.params.code = normalizeMeetingCode(req.body.meetingCode);
    return next();
  }),
  requireMeetingAccess(),
  asyncHandler(async (req, res) => {
    const { purpose, mimeType, sizeBytes } = req.body;

    if (purpose === 'chat_attachment') {
      if (!req.meeting.chatPolicy.allowAttachments && !req.isModerator) {
        throw ApiError.forbidden('Attachments are disabled by the host');
      }
      if (!ALLOWED_CHAT_MIME_TYPES.has(mimeType)) {
        throw ApiError.badRequest(`Unsupported attachment MIME type: ${mimeType}`);
      }
      if (sizeBytes > MAX_CHAT_ATTACHMENT_BYTES) {
        throw ApiError.badRequest('Attachment exceeds the 10 MB limit');
      }
    } else if (purpose === 'recording') {
      if (!req.isModerator) {
        throw ApiError.forbidden('Only hosts or co-hosts can upload meeting recordings');
      }
      if (!mimeType.startsWith('video/') && !mimeType.startsWith('audio/')) {
        throw ApiError.badRequest('Invalid recording media MIME type');
      }
      if (sizeBytes > MAX_RECORDING_CLIENT_BYTES) {
        throw ApiError.badRequest('Client recording exceeds the 100 MB direct upload limit');
      }
    }

    const resourceType =
      purpose === 'recording' ? 'video' : resolveCloudinaryResourceType(mimeType);
    const folder = `meridian/${req.meeting.meetingCode}/${purpose}`;
    const publicId = `${Date.now()}-${randomToken(6)}`;

    const params = createSignedUploadParams({
      folder,
      publicId,
      resourceType,
      deliveryType: 'authenticated',
    });

    res.json({ ok: true, data: params });
  })
);

router.post(
  '/confirm',
  optionalAuth,
  validate(confirmUploadSchema),
  asyncHandler(async (req, res, next) => {
    req.params.code = normalizeMeetingCode(req.body.meetingCode);
    return next();
  }),
  requireMeetingAccess(),
  asyncHandler(async (req, res) => {
    const { publicId, resourceType, originalName, mimeType, sizeBytes, format } = req.body;

    const file = await UploadedFile.create({
      ownerUserId: req.user?._id || null,
      ownerIdentity: req.participant?.participantIdentity || `user:${req.user?._id}`,
      meetingId: req.meeting._id,
      cloudinaryPublicId: publicId,
      resourceType,
      deliveryType: 'authenticated',
      originalName,
      mimeType,
      sizeBytes,
      format,
    });

    res.status(201).json({ ok: true, data: { file } });
  })
);

router.get(
  '/:id/url',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const file = await UploadedFile.findById(req.params.id);
    if (!file) throw ApiError.notFound('File not found');

    const meeting = await Meeting.findById(file.meetingId);
    if (!meeting) throw ApiError.notFound('Meeting not found');

    // Verify either signed-in host/participant or active meeting token
    const isHost = req.user && String(meeting.hostId) === String(req.user._id);
    if (!isHost) {
      req.params.code = meeting.meetingCode;
      await new Promise((resolve, reject) => {
        requireMeetingAccess()(req, res, (err) => (err ? reject(err) : resolve()));
      });
    }

    const signedUrl = getSignedAuthenticatedUrl({
      publicId: file.cloudinaryPublicId,
      resourceType: file.resourceType,
      deliveryType: file.deliveryType,
      format: file.format,
      expiresInSec: 900,
      attachment: req.query.download === '1',
    });

    res.json({ ok: true, data: { url: signedUrl, expiresInSec: 900 } });
  })
);

router.delete(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const file = await UploadedFile.findById(req.params.id);
    if (!file) throw ApiError.notFound('File not found');
    const meeting = await Meeting.findById(file.meetingId);

    const canDelete =
      String(file.ownerUserId || '') === String(req.user._id) ||
      (meeting && String(meeting.hostId) === String(req.user._id));

    if (!canDelete) throw ApiError.forbidden('You do not have permission to delete this file');

    await deleteCloudinaryAsset({
      publicId: file.cloudinaryPublicId,
      resourceType: file.resourceType,
      deliveryType: file.deliveryType,
    });
    await file.deleteOne();
    res.json({ ok: true, data: { deleted: true } });
  })
);

export default router;
