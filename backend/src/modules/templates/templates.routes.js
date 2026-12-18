import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { ACCESS_POLICY, SCREEN_SHARE_POLICY } from '../../constants/index.js';
import { MeetingTemplate } from '../../database/models/index.js';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { ApiError } from '../../utils/ApiError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';

const DEFAULT_TEMPLATES = [
  {
    name: 'Standard meeting',
    description: 'Open joining with camera, microphone, chat, and screen sharing enabled.',
    presetKey: 'standard',
    isDefault: true,
    settings: {
      accessPolicy: ACCESS_POLICY.OPEN,
      waitingRoomEnabled: false,
      joinBeforeHost: true,
      muteOnEntry: false,
      defaultVideoOn: true,
      screenShareMode: SCREEN_SHARE_POLICY.EVERYONE,
      defaultLayout: 'auto',
      chatEnabled: true,
      allowPrivateChat: true,
    },
  },
  {
    name: 'Private meeting',
    description: 'Signed-in accounts only with waiting room and host-first entry.',
    presetKey: 'private',
    isDefault: true,
    settings: {
      accessPolicy: ACCESS_POLICY.AUTHENTICATED_ONLY,
      waitingRoomEnabled: true,
      joinBeforeHost: false,
      muteOnEntry: true,
      defaultVideoOn: true,
      screenShareMode: SCREEN_SHARE_POLICY.HOST_ONLY,
      defaultLayout: 'gallery',
      chatEnabled: true,
      allowPrivateChat: false,
    },
  },
  {
    name: 'Presentation meeting',
    description: 'Speaker-focused layout with attendees muted on entry and host-controlled sharing.',
    presetKey: 'presentation',
    isDefault: true,
    settings: {
      accessPolicy: ACCESS_POLICY.OPEN,
      waitingRoomEnabled: false,
      joinBeforeHost: false,
      muteOnEntry: true,
      defaultVideoOn: false,
      screenShareMode: SCREEN_SHARE_POLICY.HOST_ONLY,
      defaultLayout: 'speaker',
      chatEnabled: true,
      allowPrivateChat: false,
    },
  },
];

const templateSettingsSchema = z.object({
  accessPolicy: z.enum(Object.values(ACCESS_POLICY)).default(ACCESS_POLICY.OPEN),
  waitingRoomEnabled: z.boolean().default(false),
  joinBeforeHost: z.boolean().default(true),
  muteOnEntry: z.boolean().default(false),
  defaultVideoOn: z.boolean().default(true),
  screenShareMode: z
    .enum(Object.values(SCREEN_SHARE_POLICY))
    .default(SCREEN_SHARE_POLICY.EVERYONE),
  defaultLayout: z.enum(['auto', 'gallery', 'speaker']).default('auto'),
  chatEnabled: z.boolean().default(true),
  allowPrivateChat: z.boolean().default(true),
});

const createTemplateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).optional().default(''),
  settings: templateSettingsSchema,
});

const updateTemplateSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(300).optional(),
  settings: templateSettingsSchema.partial().optional(),
});

async function ensureUserTemplates(userId) {
  const existing = await MeetingTemplate.find({ userId }).sort({ isDefault: -1, createdAt: 1 });
  if (existing.length > 0) return existing;

  const docs = await MeetingTemplate.insertMany(
    DEFAULT_TEMPLATES.map((tpl) => ({
      ...tpl,
      userId,
    }))
  );
  return docs;
}

const router = Router();
router.use(requireAuth);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const templates = await ensureUserTemplates(req.user._id);
    res.json({ ok: true, data: { templates } });
  })
);

router.post(
  '/',
  validate(createTemplateSchema),
  asyncHandler(async (req, res) => {
    const count = await MeetingTemplate.countDocuments({ userId: req.user._id });
    if (count >= 30) {
      throw ApiError.badRequest('Maximum of 30 meeting templates reached');
    }

    const template = await MeetingTemplate.create({
      userId: req.user._id,
      name: req.body.name,
      description: req.body.description || '',
      presetKey: 'custom',
      isDefault: false,
      settings: req.body.settings,
    });

    res.status(201).json({ ok: true, data: { template } });
  })
);

router.patch(
  '/:id',
  validate(updateTemplateSchema),
  asyncHandler(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw ApiError.notFound('Template not found');
    }
    const template = await MeetingTemplate.findOne({
      _id: req.params.id,
      userId: req.user._id,
    });
    if (!template) throw ApiError.notFound('Template not found');

    if (req.body.name !== undefined) template.name = req.body.name;
    if (req.body.description !== undefined) template.description = req.body.description;
    if (req.body.settings) {
      template.settings = {
        ...template.settings.toObject(),
        ...req.body.settings,
      };
    }

    await template.save();
    res.json({ ok: true, data: { template } });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw ApiError.notFound('Template not found');
    }
    const deleted = await MeetingTemplate.findOneAndDelete({
      _id: req.params.id,
      userId: req.user._id,
    });
    if (!deleted) throw ApiError.notFound('Template not found');
    res.json({ ok: true, data: { deleted: true } });
  })
);

export default router;
