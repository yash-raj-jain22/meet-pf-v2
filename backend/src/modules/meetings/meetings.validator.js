import { z } from 'zod';
import { ACCESS_POLICY, SCREEN_SHARE_POLICY } from '../../constants/index.js';

export const createMeetingSchema = z.object({
  title: z.string().trim().min(1).max(140).optional(),
  description: z.string().trim().max(2000).optional(),
  type: z.enum(['instant', 'personal']).default('instant'),
  passcode: z.string().trim().max(32).optional(),
  accessPolicy: z.enum(Object.values(ACCESS_POLICY)).optional(),
  waitingRoomEnabled: z.boolean().optional(),
  joinBeforeHost: z.boolean().optional(),
  muteOnEntry: z.boolean().optional(),
  defaultVideoOn: z.boolean().optional(),
  screenShareMode: z.enum(Object.values(SCREEN_SHARE_POLICY)).optional(),
  chatEnabled: z.boolean().optional(),
  allowPrivateChat: z.boolean().optional(),
  templateId: z.string().max(64).optional(),
});

export const joinMeetingSchema = z.object({
  displayName: z.string().trim().min(1, 'Display name is required').max(80).optional(),
  passcode: z.string().trim().max(32).optional(),
  guestKey: z.string().trim().max(120).optional(),
  invitationToken: z.string().trim().max(200).optional(),
});

export const updateControlsSchema = z.object({
  title: z.string().trim().min(1).max(140).optional(),
  isLocked: z.boolean().optional(),
  spotlightIdentity: z.string().trim().max(120).optional(),
  waitingRoomEnabled: z.boolean().optional(),
  joinBeforeHost: z.boolean().optional(),
  accessPolicy: z.enum(Object.values(ACCESS_POLICY)).optional(),
  passcode: z.string().trim().max(32).nullable().optional(),
  audioPolicy: z
    .object({
      muteOnEntry: z.boolean().optional(),
      allowSelfUnmute: z.boolean().optional(),
      allowedSpeakerIdentities: z.array(z.string()).optional(),
    })
    .optional(),
  videoPolicy: z
    .object({
      allowVideo: z.boolean().optional(),
      defaultVideoOn: z.boolean().optional(),
      defaultQuality: z.enum(['auto', 'low', 'standard', 'hd', 'full_hd']).optional(),
    })
    .optional(),
  screenSharePolicy: z
    .object({
      mode: z.enum(Object.values(SCREEN_SHARE_POLICY)).optional(),
      allowedSharerIdentities: z.array(z.string()).optional(),
    })
    .optional(),
  chatPolicy: z
    .object({
      enabled: z.boolean().optional(),
      allowPrivate: z.boolean().optional(),
      allowAttachments: z.boolean().optional(),
      announcementsOnly: z.boolean().optional(),
    })
    .optional(),
  activitiesPolicy: z
    .object({
      reactionsEnabled: z.boolean().optional(),
      raiseHandEnabled: z.boolean().optional(),
      pollsEnabled: z.boolean().optional(),
      qaEnabled: z.boolean().optional(),
      qaModerationEnabled: z.boolean().optional(),
      whiteboardEnabled: z.boolean().optional(),
      whiteboardAllowParticipants: z.boolean().optional(),
    })
    .optional(),
  recordingPolicy: z
    .object({
      mode: z.enum(['host_only', 'host_and_cohosts']).optional(),
    })
    .optional(),
});
