export const COOKIE_NAMES = {
  ACCESS_TOKEN: 'meridian_access',
  REFRESH_TOKEN: 'meridian_refresh',
  GHOST_TOKEN: 'meridian_ghost',
};

export const MEETING_STATUS = {
  SCHEDULED: 'scheduled',
  WAITING: 'waiting',
  LIVE: 'live',
  SUSPENDED: 'suspended',
  ENDING: 'ending',
  ENDED: 'ended',
  CANCELLED: 'cancelled',
};

export const ACCESS_POLICY = {
  OPEN: 'open',
  AUTHENTICATED_ONLY: 'authenticated_only',
  INVITE_ONLY: 'invite_only',
};

export const PARTICIPANT_ROLE = {
  HOST: 'host',
  COHOST: 'cohost',
  PARTICIPANT: 'participant',
  GUEST: 'guest',
  OBSERVER: 'observer',
};

export const PARTICIPANT_STATUS = {
  WAITING: 'waiting',
  ADMITTED: 'admitted',
  REJECTED: 'rejected',
  LEFT: 'left',
  REMOVED: 'removed',
  BLOCKED: 'blocked',
};

export const PRESENCE_STATE = {
  JOINING: 'joining',
  CONNECTED: 'connected',
  RECONNECTING: 'reconnecting',
  DISCONNECTED: 'disconnected',
  LEFT: 'left',
};

export const PRESENCE_DEFAULTS = {
  HEARTBEAT_INTERVAL_MS: 15_000,
  STALE_HEARTBEAT_MS: 45_000,
  DISCONNECT_GRACE_MS: 20_000,
  UNLOAD_GRACE_MS: 4_000,
  HOST_RECONNECT_GRACE_MS: 45_000,
  SWEEP_INTERVAL_MS: 5_000,
};

export const SCREEN_SHARE_POLICY = {
  EVERYONE: 'everyone',
  HOST_ONLY: 'host_only',
  SELECTED: 'selected',
  APPROVAL_REQUIRED: 'approval_required',
};

export const RECORDING_STATUS = {
  REQUESTED: 'requested',
  STARTING: 'starting',
  RECORDING: 'recording',
  IN_PROGRESS: 'in_progress',
  PAUSED: 'paused',
  STOP_REQUESTED: 'stop_requested',
  STOPPING: 'stopping',
  PROCESSING: 'processing',
  APPLYING_BRANDING: 'applying_branding',
  UPLOAD_PENDING: 'upload_pending',
  UPLOADING: 'uploading',
  READY: 'ready',
  COMPLETED: 'completed',
  FAILED: 'failed',
};

export const JOB_TYPE = {
  SEND_EMAIL: 'send_email',
  MEETING_REMINDER: 'meeting_reminder',
  EMAIL_CAMPAIGN: 'email_campaign',
  EMAIL_CAMPAIGN_BATCH: 'email_campaign_batch',
  EMAIL_AUTOMATION: 'email_automation',
  PROCESS_RECORDING: 'process_recording',
  STOP_AND_RECONCILE_EGRESS: 'stop_and_reconcile_egress',
  UPLOAD_RECORDING_DRIVE: 'upload_recording_drive',
  GENERATE_AI_SUMMARY: 'generate_ai_summary',
  CLEANUP_EXPIRED: 'cleanup_expired',
};

export const JOB_PRIORITY = {
  HIGH: 1,
  NORMAL: 5,
  LOW: 10,
};

export const JOB_STATUS = {
  PENDING: 'pending',
  PROCESSING: 'processing',
  COMPLETED: 'completed',
  FAILED: 'failed',
};

export const AVATAR_PALETTE = [
  '#2563EB',
  '#4F46E5',
  '#0891B2',
  '#059669',
  '#D97706',
  '#DB2777',
  '#7C3AED',
  '#0D9488',
];

export const ALLOWED_CHAT_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/zip',
  'application/x-zip-compressed',
  'application/x-compressed',
  'multipart/x-zip',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/ogg',
  'audio/webm',
  'audio/mp4',
  'audio/aac',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/ogg',
]);

export const MAX_CHAT_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_RECORDING_CLIENT_BYTES = 100 * 1024 * 1024; // 100 MB Cloudinary safe boundary

export const OWNER_PERMISSIONS = [
  'owner.dashboard.view',
  'owner.meetings.view',
  'owner.meetings.manage',
  'owner.meetings.intervene',
  'owner.meetings.terminate',
  'owner.meetings.participants.manage',
  'owner.meetings.audio.manage',
  'owner.meetings.video.manage',
  'owner.meetings.chat.manage',
  'owner.meetings.screen_share.manage',
  'owner.meetings.recording.manage',
  'owner.meetings.host_settings.manage',
  'owner.users.view',
  'owner.users.suspend',
  'owner.users.restore',
  'owner.users.revoke_sessions',
  'owner.security.investigate',
  'owner.audit.view',
  'owner.emergency.execute',
];

export const ROLE_LEVELS = {
  OWNER: 'OWNER',
  SUPER_ADMIN: 'SUPER_ADMIN',
  ADMIN: 'ADMIN',
  MODERATOR: 'MODERATOR',
  SUPPORT_AGENT: 'SUPPORT_AGENT',
  USER: 'USER',
};
