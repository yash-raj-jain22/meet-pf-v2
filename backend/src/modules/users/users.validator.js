import { z } from 'zod';
import { isValidTimeZone } from '../../utils/timezone.js';

export const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  avatarColor: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/)
    .optional(),
  avatarUrl: z
    .string()
    .trim()
    .max(500)
    .refine(
      (v) => v === '' || /^https?:\/\//i.test(v),
      'Profile picture must be a valid http(s) URL'
    )
    .optional(),
});

export const updatePreferencesSchema = z.object({
  audio: z
    .object({
      preferredMicId: z.string().max(200).optional(),
      preferredSpeakerId: z.string().max(200).optional(),
      noiseSuppression: z.boolean().optional(),
      echoCancellation: z.boolean().optional(),
      autoGainControl: z.boolean().optional(),
      originalSound: z.boolean().optional(),
      pushToTalk: z.boolean().optional(),
    })
    .optional(),
  video: z
    .object({
      preferredCameraId: z.string().max(200).optional(),
      defaultQuality: z.enum(['auto', 'low', 'standard', 'hd', 'full_hd']).optional(),
      mirrorVideo: z.boolean().optional(),
      backgroundEffect: z.enum(['none', 'blur', 'virtual']).optional(),
      virtualBackgroundId: z.string().max(200).optional(),
      optimizationMode: z.enum(['adaptive', 'prefer_quality', 'prefer_stability']).optional(),
      bandwidthSaver: z.boolean().optional(),
    })
    .optional(),
  meeting: z
    .object({
      muteOnJoin: z.boolean().optional(),
      cameraOffOnJoin: z.boolean().optional(),
      defaultLayout: z
        .enum(['auto', 'gallery', 'speaker', 'focus', 'sidebar', 'presentation', 'spotlight', 'compact'])
        .optional(),
      autoMinimizeOnTabSwitch: z.boolean().optional(),
      captionsEnabled: z.boolean().optional(),
      captionLanguage: z.string().max(20).optional(),
      notificationsSound: z.boolean().optional(),
      joinNotification: z.boolean().optional(),
    })
    .optional(),
  recording: z
    .object({
      defaultDestination: z.enum(['google_drive', 'onedrive', 'dropbox', 'app_storage', 'ask']).optional(),
      defaultMode: z.enum(['video', 'audio_only']).optional(),
      defaultAccessPolicy: z.enum(['host_only', 'participants', 'invited']).optional(),
      retentionDays: z.number().int().min(1).max(365).optional(),
      autoTranscribe: z.boolean().optional(),
    })
    .optional(),
  notifications: z
    .object({
      emailEnabled: z.boolean().optional(),
      inAppEnabled: z.boolean().optional(),
      meetingRemindersEnabled: z.boolean().optional(),
      browserNotifications: z.boolean().optional(),
      reminderTimings: z.array(z.number().int().min(1).max(10080)).min(1).max(6).optional(),
      timezone: z
        .string()
        .trim()
        .max(80)
        .refine((v) => !v || isValidTimeZone(v), 'Invalid IANA timezone identifier')
        .optional(),
      chatPreviewMode: z.enum(['full', 'sender_only', 'hidden']).optional(),
      muteChatToasts: z.boolean().optional(),
      muteDuringScreenShare: z.boolean().optional(),
      desktopNotifications: z.boolean().optional(),
    })
    .optional(),
  privacy: z
    .object({
      allowExternalAi: z.boolean().optional(),
    })
    .optional(),
  appearance: z
    .object({
      theme: z.enum(['light', 'dark', 'system']).optional(),
      reducedMotion: z.boolean().optional(),
    })
    .optional(),
});

export const deleteAccountSchema = z.object({
  password: z.string().optional().default(''),
  actionProofToken: z.string().optional().default(''),
  confirmText: z.literal('DELETE', {
    errorMap: () => ({ message: 'Type DELETE exactly to confirm account removal' }),
  }),
});

export const avatarSignatureSchema = z.object({
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp'], {
    errorMap: () => ({ message: 'Only JPEG, PNG, and WebP images are allowed for avatars' }),
  }),
  sizeBytes: z
    .number()
    .int()
    .positive()
    .max(5 * 1024 * 1024, 'Avatar image must be 5 MB or smaller'),
  width: z.number().int().positive().max(4096).optional(),
  height: z.number().int().positive().max(4096).optional(),
});

export const saveAvatarSchema = z.object({
  avatarUrl: z
    .string()
    .trim()
    .min(1)
    .max(600)
    .refine((v) => /^https:\/\//i.test(v), 'Avatar URL must use HTTPS'),
  publicId: z.string().trim().min(1).max(240),
});
