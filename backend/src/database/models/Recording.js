import mongoose from 'mongoose';
import { RECORDING_STATUS } from '../../constants/index.js';

const recordingSchema = new mongoose.Schema(
  {
    meetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      required: true,
      index: true,
    },
    startedByUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    title: {
      type: String,
      default: '',
    },
    mode: {
      type: String,
      enum: ['video', 'audio_only'],
      default: 'video',
    },
    source: {
      type: String,
      enum: ['livekit_egress', 'client_capture'],
      required: true,
    },
    egressId: {
      type: String,
      default: '',
      index: true,
    },
    status: {
      type: String,
      enum: Object.values(RECORDING_STATUS),
      default: RECORDING_STATUS.RECORDING,
      index: true,
    },
    processingStatus: {
      type: String,
      enum: Object.values(RECORDING_STATUS),
      default: RECORDING_STATUS.RECORDING,
      index: true,
    },
    destination: {
      type: String,
      enum: ['google_drive', 'app_storage'],
      default: 'google_drive',
      index: true,
    },
    destinationFolderId: {
      type: String,
      default: '',
    },
    destinationFolderName: {
      type: String,
      default: '',
    },
    uploadStatus: {
      type: String,
      enum: ['pending', 'uploading', 'completed', 'failed', 'action_required', 'skipped'],
      default: 'pending',
      index: true,
    },
    uploadProgress: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },
    uploadAttempts: {
      type: Number,
      default: 0,
    },
    uploadError: {
      type: String,
      default: '',
    },
    sourceFileUrl: {
      type: String,
      select: false,
      default: '',
    },
    driveFileId: {
      type: String,
      default: '',
      index: true,
    },
    driveWebViewLink: {
      type: String,
      default: '',
    },
    driveAccountEmail: {
      type: String,
      default: '',
    },
    cloudinaryPublicId: {
      type: String,
      default: '',
    },
    resourceType: {
      type: String,
      enum: ['video', 'raw'],
      default: 'video',
    },
    deliveryType: {
      type: String,
      enum: ['authenticated', 'private'],
      default: 'authenticated',
    },
    s3Bucket: {
      type: String,
      default: '',
    },
    s3Key: {
      type: String,
      default: '',
    },
    format: {
      type: String,
      default: 'mp4',
    },
    durationSec: {
      type: Number,
      default: 0,
    },
    sizeBytes: {
      type: Number,
      default: 0,
    },
    accessPolicy: {
      type: String,
      enum: ['host_only', 'participants', 'invited'],
      default: 'host_only',
    },
    consentAcknowledgedIdentities: {
      type: [String],
      default: [],
    },
    retentionDays: {
      type: Number,
      default: 30,
      min: 1,
      max: 365,
    },
    startedAt: {
      type: Date,
      default: Date.now,
    },
    pausedAt: {
      type: Date,
      default: null,
    },
    endedAt: {
      type: Date,
      default: null,
    },
    expiresAt: {
      type: Date,
      default: null,
      index: true,
    },
    errorMessage: {
      type: String,
      default: '',
    },
  },
  { timestamps: true }
);

recordingSchema.index({ meetingId: 1, createdAt: -1 });

export const Recording = mongoose.model('Recording', recordingSchema);
