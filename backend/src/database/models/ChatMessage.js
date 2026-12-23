import mongoose from 'mongoose';

const receiptEntrySchema = new mongoose.Schema(
  {
    participantIdentity: { type: String, required: true },
    displayName: { type: String, default: '' },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const attachmentSchema = new mongoose.Schema(
  {
    fileId: { type: mongoose.Schema.Types.ObjectId, ref: 'UploadedFile' },
    name: { type: String, required: true },
    mimeType: { type: String, required: true },
    sizeBytes: { type: Number, required: true },
    resourceType: { type: String, enum: ['image', 'video', 'raw'], required: true },
  },
  { _id: false }
);

const chatMessageSchema = new mongoose.Schema(
  {
    meetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      required: true,
      index: true,
    },
    seq: {
      type: Number,
      required: true,
    },
    clientMessageId: {
      type: String,
      required: true,
    },
    senderIdentity: {
      type: String,
      required: true,
    },
    senderUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    senderName: {
      type: String,
      required: true,
      maxlength: 80,
    },
    scope: {
      type: String,
      enum: ['public', 'private', 'announcement'],
      default: 'public',
    },
    recipientIdentity: {
      type: String,
      default: '',
    },
    recipientName: {
      type: String,
      default: '',
    },
    content: {
      type: String,
      trim: true,
      maxlength: 4000,
      default: '',
    },
    attachments: {
      type: [attachmentSchema],
      default: [],
    },
    deliveredTo: {
      type: [receiptEntrySchema],
      default: [],
    },
    readBy: {
      type: [receiptEntrySchema],
      default: [],
    },
    deletedAt: {
      type: Date,
      default: null,
    },
    deletedByIdentity: {
      type: String,
      default: '',
    },
    deletedByName: {
      type: String,
      default: '',
    },
    deletionReason: {
      type: String,
      default: '',
    },
  },
  { timestamps: true }
);

chatMessageSchema.index({ meetingId: 1, seq: 1 }, { unique: true });
chatMessageSchema.index({ meetingId: 1, senderIdentity: 1, clientMessageId: 1 }, { unique: true });

export const ChatMessage = mongoose.model('ChatMessage', chatMessageSchema);
