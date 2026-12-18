import mongoose from 'mongoose';

const userSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 80,
    },
    avatarUrl: {
      type: String,
      default: '',
    },
    avatarColor: {
      type: String,
      default: '#2563EB',
    },
    personalMeetingCode: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    role: {
      type: String,
      enum: ['owner', 'member'],
      default: 'member',
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    twoFactor: {
      enabled: { type: Boolean, default: false },
      secretEncrypted: { type: String, select: false, default: '' },
      pendingSecretEncrypted: { type: String, select: false, default: '' },
      backupCodesHash: { type: [String], select: false, default: [] },
    },
    passwordReset: {
      tokenHash: { type: String, select: false, default: '' },
      expiresAt: { type: Date, select: false, default: null },
    },
    integrations: {
      googleDrive: {
        connected: { type: Boolean, default: false },
        email: { type: String, default: '' },
        googleSub: { type: String, default: '' },
        scope: { type: String, default: '' },
        refreshTokenEncrypted: { type: String, select: false, default: '' },
        accessTokenEncrypted: { type: String, select: false, default: '' },
        tokenExpiresAt: { type: Date, select: false, default: null },
        selectedFolderId: { type: String, default: 'root' },
        selectedFolderName: { type: String, default: 'My Drive' },
        status: {
          type: String,
          enum: ['disconnected', 'connected', 'revoked', 'expired'],
          default: 'disconnected',
        },
        lastError: { type: String, default: '' },
        connectedAt: { type: Date, default: null },
      },
    },
    lastActiveAt: {
      type: Date,
      default: Date.now,
    },
    preferences: {
      audio: {
        preferredMicId: { type: String, default: '' },
        preferredSpeakerId: { type: String, default: '' },
        noiseSuppression: { type: Boolean, default: true },
        echoCancellation: { type: Boolean, default: true },
        autoGainControl: { type: Boolean, default: true },
        originalSound: { type: Boolean, default: false },
        pushToTalk: { type: Boolean, default: false },
      },
      video: {
        preferredCameraId: { type: String, default: '' },
        defaultQuality: {
          type: String,
          enum: ['auto', 'low', 'standard', 'hd', 'full_hd'],
          default: 'auto',
        },
        mirrorVideo: { type: Boolean, default: true },
        backgroundEffect: {
          type: String,
          enum: ['none', 'blur', 'virtual'],
          default: 'none',
        },
        virtualBackgroundId: { type: String, default: '' },
        optimizationMode: {
          type: String,
          enum: ['adaptive', 'prefer_quality', 'prefer_stability'],
          default: 'adaptive',
        },
        bandwidthSaver: { type: Boolean, default: false },
      },
      meeting: {
        muteOnJoin: { type: Boolean, default: false },
        cameraOffOnJoin: { type: Boolean, default: false },
        defaultLayout: {
          type: String,
          enum: ['auto', 'gallery', 'speaker'],
          default: 'auto',
        },
        captionsEnabled: { type: Boolean, default: false },
        captionLanguage: { type: String, default: 'en-US' },
        notificationsSound: { type: Boolean, default: true },
        joinNotification: { type: Boolean, default: true },
      },
      recording: {
        defaultDestination: {
          type: String,
          enum: ['google_drive', 'app_storage', 'ask'],
          default: 'ask',
        },
        defaultMode: {
          type: String,
          enum: ['video', 'audio_only'],
          default: 'video',
        },
        defaultAccessPolicy: {
          type: String,
          enum: ['host_only', 'participants', 'invited'],
          default: 'host_only',
        },
        retentionDays: { type: Number, default: 30, min: 1, max: 365 },
        autoTranscribe: { type: Boolean, default: true },
      },
      notifications: {
        emailEnabled: { type: Boolean, default: true },
        inAppEnabled: { type: Boolean, default: true },
        meetingRemindersEnabled: { type: Boolean, default: true },
      },
      appearance: {
        theme: {
          type: String,
          enum: ['light', 'dark', 'system'],
          default: 'light',
        },
        reducedMotion: { type: Boolean, default: false },
      },
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        ret.id = String(ret._id);
        delete ret.passwordHash;
        if (ret.twoFactor) {
          ret.twoFactor = { enabled: Boolean(ret.twoFactor.enabled) };
        }
        if (ret.integrations?.googleDrive) {
          const gd = ret.integrations.googleDrive;
          ret.integrations.googleDrive = {
            connected: Boolean(gd.connected),
            email: gd.email || '',
            selectedFolderId: gd.selectedFolderId || 'root',
            selectedFolderName: gd.selectedFolderName || 'My Drive',
            status: gd.status || 'disconnected',
            lastError: gd.lastError || '',
            connectedAt: gd.connectedAt || null,
          };
        }
        return ret;
      },
    },
  }
);

export const User = mongoose.model('User', userSchema);
