import { z } from 'zod';

export const admitSchema = z.object({
  participantIdentity: z.string().trim().optional(),
  admitAll: z.boolean().optional(),
});

export const rejectSchema = z.object({
  participantIdentity: z.string().trim().min(1),
});

export const updatePermissionsSchema = z.object({
  canSpeak: z.boolean().optional(),
  canShareVideo: z.boolean().optional(),
  canShareScreen: z.boolean().optional(),
});

export const roleSchema = z.object({
  role: z.enum(['cohost', 'participant']),
});

export const removeSchema = z.object({
  blockRejoin: z.boolean().optional(),
});

export const transferHostSchema = z.object({
  targetIdentity: z.string().trim().min(1),
});

export const muteAllSchema = z.object({
  restrictUnmute: z.boolean().optional(),
});
