import mongoose from 'mongoose';

const aiUsageLogSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    meetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      default: null,
      index: true,
    },
    feature: {
      type: String,
      enum: [
        'meeting_summary',
        'transcript_qa',
        'meeting_assistant',
        'chat_assistant',
        'document_analysis',
        'connection_test',
      ],
      default: 'meeting_summary',
      index: true,
    },
    provider: {
      type: String,
      enum: ['groq', 'gemini', 'openai', 'extractive_local'],
      required: true,
      index: true,
    },
    model: {
      type: String,
      default: '',
    },
    fallbackFrom: {
      type: String,
      default: '',
    },
    status: {
      type: String,
      enum: ['success', 'failed', 'fallback_success'],
      required: true,
      index: true,
    },
    promptTokens: {
      type: Number,
      default: 0,
    },
    completionTokens: {
      type: Number,
      default: 0,
    },
    totalTokens: {
      type: Number,
      default: 0,
    },
    estimatedCostUsd: {
      type: Number,
      default: 0,
    },
    latencyMs: {
      type: Number,
      default: 0,
    },
    errorCode: {
      type: String,
      default: '',
    },
    errorMessage: {
      type: String,
      default: '',
    },
  },
  { timestamps: true }
);

aiUsageLogSchema.index({ createdAt: -1 });

export const AIUsageLog = mongoose.model('AIUsageLog', aiUsageLogSchema);
