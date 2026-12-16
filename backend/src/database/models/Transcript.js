import mongoose from 'mongoose';

const segmentSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    speakerIdentity: { type: String, required: true },
    speakerName: { type: String, required: true },
    text: { type: String, required: true, trim: true, maxlength: 4000 },
    language: { type: String, default: 'en-US' },
    timestampMs: { type: Number, required: true },
    relativeSec: { type: Number, default: 0 },
    confidence: { type: Number, default: 1 },
  },
  { _id: false }
);

const transcriptSchema = new mongoose.Schema(
  {
    meetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      required: true,
      unique: true,
      index: true,
    },
    language: {
      type: String,
      default: 'en-US',
    },
    consentDisclosedAt: {
      type: Date,
      default: Date.now,
    },
    segments: {
      type: [segmentSchema],
      default: [],
    },
    aiSummary: {
      status: {
        type: String,
        enum: ['none', 'queued', 'processing', 'ready', 'failed'],
        default: 'none',
      },
      provider: { type: String, default: '' },
      overview: { type: String, default: '' },
      keyPoints: { type: [String], default: [] },
      decisions: { type: [String], default: [] },
      actionItems: {
        type: [
          {
            task: String,
            owner: String,
            dueCue: String,
            _id: false,
          },
        ],
        default: [],
      },
      keyTimestamps: {
        type: [
          {
            relativeSec: Number,
            label: String,
            _id: false,
          },
        ],
        default: [],
      },
      generatedAt: { type: Date, default: null },
      errorMessage: { type: String, default: '' },
    },
    retentionDays: {
      type: Number,
      default: 90,
      min: 1,
      max: 730,
    },
    expiresAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

transcriptSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, sparse: true });
transcriptSchema.index(
  { 'segments.text': 'text' },
  { language_override: 'mongoTextLang' }
);

export const Transcript = mongoose.model('Transcript', transcriptSchema);
