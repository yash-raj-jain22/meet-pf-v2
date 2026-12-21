import mongoose from 'mongoose';

const emailAutomationRuleSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
    },
    description: {
      type: String,
      default: '',
    },
    trigger: {
      type: String,
      enum: [
        'meeting_reminder',
        'post_meeting_followup',
        'recording_ready',
        'recording_failed',
        'storage_disconnected',
        'user_inactivity',
        'maintenance',
        'security_alert',
      ],
      required: true,
      index: true,
    },
    offsetMinutes: {
      type: Number,
      default: 60,
    },
    inactivityDays: {
      type: Number,
      default: 30,
    },
    templateKey: {
      type: String,
      required: true,
    },
    category: {
      type: String,
      enum: ['transactional', 'newsletter', 'meeting_reminder', 'security', 'app_update'],
      default: 'meeting_reminder',
    },
    enabled: {
      type: Boolean,
      default: true,
    },
    lastRunAt: {
      type: Date,
      default: null,
    },
    totalSent: {
      type: Number,
      default: 0,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

export const EmailAutomationRule = mongoose.model(
  'EmailAutomationRule',
  emailAutomationRuleSchema
);
