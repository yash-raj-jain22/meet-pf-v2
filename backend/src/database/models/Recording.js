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
      index: true,
    },
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    title: {
      type: String,
      default: '',
    },
    fileName: {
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
      default: RECORDING_STATUS.REQUESTED,
      index: true,
    },
    processingStatus: {
      type: String,
      enum: Object.values(RECORDING_STATUS),
      default: RECORDING_STATUS.REQUESTED,
      index: true,
    },
    destination: {
      type: String,
      enum: ['google_drive', 'onedrive', 'dropbox', 'app_storage'],
      default: 'google_drive',
      index: true,
    },
    storageProvider: {
      type: String,
      enum: ['google_drive', 'onedrive', 'dropbox', 'app_storage'],
      default: 'google_drive',
      index: true,
    },
    googleDriveConnectionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'UserGoogleDriveConnection',
      default: null,
      index: true,
    },
    destinationFolderId: {
      type: String,
      default: '',
    },
    googleDriveFolderId: {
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
    retryCount: {
      type: Number,
      default: 0,
    },
    webhookProcessedAt: {
      type: Date,
      default: null,
    },
    stopRequestedAt: {
      type: Date,
      default: null,
    },
    stoppedAt: {
      type: Date,
      default: null,
    },
    lastEgressCheckAt: {
      type: Date,
      default: null,
    },
    brandingStatus: {
      type: String,
      enum: ['pending', 'processing', 'applied', 'skipped', 'failed'],
      default: 'pending',
    },
    brandingDetails: {
      type: String,
      default: '',
    },
    egressStatus: {
      type: String,
      default: '',
    },
    uploadError: {
      type: String,
      default: '',
    },
    errorDetails: {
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
    googleDriveFileId: {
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
    cloudFileId: {
      type: String,
      default: '',
      index: true,
    },
    cloudWebUrl: {
      type: String,
      default: '',
    },
    cloudAccountEmail: {
      type: String,
      default: '',
    },
    retentionNotifiedAt: {
      type: Date,
      default: null,
    },
    retentionDeletedAt: {
      type: Date,
      default: null,
    },
    retentionDeleteStatus: {
      type: String,
      enum: ['', 'pending_retry', 'deleted', 'failed'],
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
    duration: {
      type: Number,
      default: 0,
    },
    sizeBytes: {
      type: Number,
      default: 0,
    },
    fileSize: {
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
    requestedAt: {
      type: Date,
      default: Date.now,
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
    uploadedAt: {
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
recordingSchema.index({ ownerId: 1, createdAt: -1 });
recordingSchema.index({ startedByUserId: 1, uploadStatus: 1 });
recordingSchema.index({ status: 1, updatedAt: 1 });
recordingSchema.index({ egressId: 1, status: 1 });

// Keep Section 8 canonical fields and legacy aliases synchronized automatically
recordingSchema.pre('validate', function syncRecordingFields(next) {
  if (!this.ownerId && this.startedByUserId) this.ownerId = this.startedByUserId;
  if (!this.startedByUserId && this.ownerId) this.startedByUserId = this.ownerId;
  if (!this.createdBy && this.startedByUserId) this.createdBy = this.startedByUserId;

  if (this.destination && !this.storageProvider) this.storageProvider = this.destination;
  if (this.storageProvider && !this.destination) this.destination = this.storageProvider;

  if (this.driveFileId) this.googleDriveFileId = this.driveFileId;
  else if (this.googleDriveFileId) this.driveFileId = this.googleDriveFileId;

  if (this.destinationFolderId) this.googleDriveFolderId = this.destinationFolderId;
  else if (this.googleDriveFolderId) this.destinationFolderId = this.googleDriveFolderId;

  if (this.title && !this.fileName) this.fileName = `${this.title}.${this.format || 'webm'}`;
  if (this.sizeBytes > 0) this.fileSize = this.sizeBytes;
  else if (this.fileSize > 0) this.sizeBytes = this.fileSize;

  if (this.durationSec > 0) this.duration = this.durationSec;
  else if (this.duration > 0) this.durationSec = this.duration;

  if (this.uploadError) this.errorDetails = this.uploadError;
  else if (this.errorDetails) this.uploadError = this.errorDetails;

  if ((this.uploadAttempts || 0) > (this.retryCount || 0)) this.retryCount = this.uploadAttempts;
  else if ((this.retryCount || 0) > (this.uploadAttempts || 0)) this.uploadAttempts = this.retryCount;

  next();
});

export const Recording = mongoose.model('Recording', recordingSchema);
