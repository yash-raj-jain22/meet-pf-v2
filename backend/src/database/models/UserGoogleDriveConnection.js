import mongoose from 'mongoose';

const userGoogleDriveConnectionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
      index: true,
    },
    googleAccountEmail: {
      type: String,
      trim: true,
      lowercase: true,
      default: '',
    },
    googleSub: {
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
      default: 'My Drive',
    },
    connectionStatus: {
      type: String,
      enum: ['disconnected', 'connected', 'revoked', 'expired'],
      default: 'disconnected',
      index: true,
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
        delete ret.googleSub;
        return ret;
      },
    },
  }
);

export const UserGoogleDriveConnection = mongoose.model(
  'UserGoogleDriveConnection',
  userGoogleDriveConnectionSchema
);
