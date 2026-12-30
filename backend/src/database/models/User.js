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
    username: {
      type: String,
      lowercase: true,
      trim: true,
      sparse: true,
      unique: true,
    },
    passwordHash: {
      type: String,
      default: '',
      select: false,
    },
    hasPassword: {
      type: Boolean,
      default: true,
    },
    emailVerified: {
      type: Boolean,
      default: false,
    },
    emailVerifiedAt: {
      type: Date,
      default: null,
    },
    authProviders: {
      google: {
        sub: { type: String },
        email: { type: String, default: '' },
        emailVerified: { type: Boolean, default: false },
        picture: { type: String, default: '' },
        linkedAt: { type: Date, default: null },
      },
    },
    newsletter: {
      optedIn: { type: Boolean, default: false },
      consentTimestamp: { type: Date, default: null },
      promptDismissedAt: { type: Date, default: null },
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
    avatarPublicId: {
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
    adminRoleKey: {
      type: String,
      default: '',
      index: true,
    },
    tokenVersion: {
      type: Number,
      default: 0,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    subscriptionPlan: {
      type: String,
      default: 'personal_private',
    },
    suspendedAt: {
      type: Date,
      default: null,
    },
    suspensionReason: {
      type: String,
      default: '',
    },
    suspendedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    lockedUntil: {
      type: Date,
      default: null,
    },
    lockReason: {
      type: String,
      default: '',
    },
    requireMfaReenrollment: {
      type: Boolean,
      default: false,
    },
    supportNotes: {
      type: [
        new mongoose.Schema(
          {
            id: { type: String, required: true },
            note: { type: String, required: true, maxlength: 1000 },
            authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
            authorEmail: { type: String, default: '' },
            createdAt: { type: Date, default: Date.now },
          },
          { _id: false }
        ),
      ],
      default: [],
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
          enum: ['auto', 'gallery', 'speaker', 'focus', 'sidebar', 'presentation', 'spotlight', 'compact'],
          default: 'auto',
        },
        autoMinimizeOnTabSwitch: { type: Boolean, default: true },
        captionsEnabled: { type: Boolean, default: false },
        captionLanguage: { type: String, default: 'en-US' },
        notificationsSound: { type: Boolean, default: true },
        joinNotification: { type: Boolean, default: true },
      },
      recording: {
        defaultDestination: {
          type: String,
          enum: ['google_drive', 'onedrive', 'dropbox', 'app_storage', 'ask'],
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
        browserNotifications: { type: Boolean, default: false },
        reminderTimings: { type: [Number], default: [15] },
        timezone: { type: String, default: 'UTC' },
        chatPreviewMode: {
          type: String,
          enum: ['full', 'sender_only', 'hidden'],
          default: 'full',
        },
        muteChatToasts: { type: Boolean, default: false },
        muteDuringScreenShare: { type: Boolean, default: false },
        desktopNotifications: { type: Boolean, default: false },
      },
      privacy: {
        allowExternalAi: { type: Boolean, default: true },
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
    legalAcceptance: {
      termsVersion: { type: String, default: '' },
      privacyVersion: { type: String, default: '' },
      acceptedAt: { type: Date, default: null },
    },
    deletedAt: {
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
        return ret;
      },
    },
  }
);

userSchema.index(
  { 'authProviders.google.sub': 1 },
  { unique: true, partialFilterExpression: { 'authProviders.google.sub': { $type: 'string', $gt: '' } } }
);

export const User = mongoose.model('User', userSchema);
