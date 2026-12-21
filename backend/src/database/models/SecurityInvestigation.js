import mongoose from 'mongoose';

const securityInvestigationSchema = new mongoose.Schema(
  {
    caseNumber: {
      type: String,
      required: true,
      unique: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 2000,
      default: '',
    },
    severity: {
      type: String,
      enum: ['low', 'medium', 'high', 'critical'],
      default: 'medium',
      index: true,
    },
    status: {
      type: String,
      enum: ['open', 'investigating', 'mitigated', 'closed'],
      default: 'open',
      index: true,
    },
    targetUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    targetMeetingCode: {
      type: String,
      default: '',
      lowercase: true,
    },
    assignedToUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    createdByUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    linkedEventIds: {
      type: [mongoose.Schema.Types.ObjectId],
      ref: 'SecurityEvent',
      default: [],
    },
    notes: {
      type: [
        {
          id: { type: String, required: true },
          note: { type: String, required: true, maxlength: 1000 },
          authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
          authorEmail: { type: String, default: '' },
          createdAt: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
    resolution: {
      type: String,
      default: '',
      maxlength: 1000,
    },
    closedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

securityInvestigationSchema.index({ createdAt: -1 });

export const SecurityInvestigation = mongoose.model(
  'SecurityInvestigation',
  securityInvestigationSchema
);
