import mongoose from 'mongoose';

const emailTemplateSchema = new mongoose.Schema(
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
      trim: true,
    },
    category: {
      type: String,
      enum: ['transactional', 'newsletter', 'meeting_reminder', 'security', 'app_update'],
      default: 'transactional',
    },
    description: {
      type: String,
      default: '',
    },
    subject: {
      type: String,
      required: true,
    },
    htmlBody: {
      type: String,
      required: true,
    },
    textBody: {
      type: String,
      default: '',
    },
    defaultSubject: {
      type: String,
      required: true,
    },
    defaultHtmlBody: {
      type: String,
      required: true,
    },
    defaultTextBody: {
      type: String,
      default: '',
    },
    variables: {
      type: [String],
      default: [],
    },
    enabled: {
      type: Boolean,
      default: true,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

export const EmailTemplate = mongoose.model('EmailTemplate', emailTemplateSchema);
