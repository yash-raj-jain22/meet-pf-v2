import mongoose from 'mongoose';

const userStorageConnectionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    provider: {
      type: String,
      enum: ['onedrive', 'dropbox'],
      required: true,
      index: true,
    },
    accountEmail: {
      type: String,
      trim: true,
      lowercase: true,
      default: '',
    },
    accountName: {
      type: String,
      default: '',
    },
    providerAccountId: {
      type: String,
      default: '',
    },
    scope: {
      type: String,
      default: '',
    },
    encryptedAccessToken: {
      type: String,
      select: false,
      default: '',
    },
    encryptedRefreshToken: {
      type: String,
      select: false,
      default: '',
    },
    tokenExpiry: {
      type: Date,
      select: false,
      default: null,
    },
    selectedFolderId: {
      type: String,
      default: 'root',
    },
    selectedFolderName: {
      type: String,
      default: 'Root Folder',
    },
    connectionStatus: {
      type: String,
      enum: ['disconnected', 'connected', 'revoked', 'expired'],
      default: 'disconnected',
      index: true,
    },
    quotaTotalBytes: {
      type: Number,
      default: null,
    },
    quotaUsedBytes: {
      type: Number,
      default: null,
    },
    lastError: {
      type: String,
      default: '',
    },
    connectedAt: {
      type: Date,
      default: null,
    },
    lastValidatedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        ret.id = String(ret._id);
        delete ret.encryptedAccessToken;
        delete ret.encryptedRefreshToken;
        delete ret.tokenExpiry;
        delete ret.providerAccountId;
        return ret;
      },
    },
  }
);

userStorageConnectionSchema.index({ userId: 1, provider: 1 }, { unique: true });

export const UserStorageConnection = mongoose.model(
  'UserStorageConnection',
  userStorageConnectionSchema
);
