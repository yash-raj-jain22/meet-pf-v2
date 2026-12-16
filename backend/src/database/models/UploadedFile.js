import mongoose from 'mongoose';

const uploadedFileSchema = new mongoose.Schema(
  {
    ownerUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    ownerIdentity: {
      type: String,
      required: true,
    },
    meetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      required: true,
      index: true,
    },
    cloudinaryPublicId: {
      type: String,
      required: true,
      unique: true,
    },
    resourceType: {
      type: String,
      enum: ['image', 'video', 'raw'],
      required: true,
    },
    deliveryType: {
      type: String,
      enum: ['authenticated', 'private'],
      default: 'authenticated',
    },
    originalName: {
      type: String,
      required: true,
      maxlength: 255,
    },
    mimeType: {
      type: String,
      required: true,
    },
    sizeBytes: {
      type: Number,
      required: true,
    },
    format: {
      type: String,
      default: '',
    },
  },
  { timestamps: true }
);

uploadedFileSchema.index({ meetingId: 1, createdAt: -1 });

export const UploadedFile = mongoose.model('UploadedFile', uploadedFileSchema);
