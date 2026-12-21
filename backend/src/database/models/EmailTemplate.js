import mongoose from 'mongoose';

const emailTemplateVersionSchema = new mongoose.Schema(
  {
    version: { type: Number, required: true },
    subject: { type: String, default: '' },
    previewText: { type: String, default: '' },
    htmlBody: { type: String, default: '' },
    textBody: { type: String, default: '' },
    blocks: { type: [mongoose.Schema.Types.Mixed], default: [] },
    stylePreset: { type: String, default: 'minimal_clean' },
    savedAt: { type: Date, default: Date.now },
    savedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    note: { type: String, default: '' },
  },
  { _id: false }
);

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
      enum: ['transactional', 'otp', 'security', 'meeting_reminder', 'newsletter', 'marketing', 'app_update'],
      default: 'transactional',
    },
    description: {
      type: String,
      default: '',
    },
    stylePreset: {
      type: String,
      enum: ['minimal_clean', 'editorial_card', 'executive_bold', 'security_alert'],
      default: 'minimal_clean',
    },
    previewText: {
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
    blocks: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    useGlobalHeader: {
      type: Boolean,
      default: true,
    },
    useGlobalFooter: {
      type: Boolean,
      default: true,
    },
    headerOverride: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    footerOverride: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    senderOverrideEnabled: {
      type: Boolean,
      default: false,
    },
    senderName: {
      type: String,
      default: '',
    },
    senderEmail: {
      type: String,
      default: '',
    },
    replyToEmail: {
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
    defaultBlocks: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    variables: {
      type: [String],
      default: [],
    },
    requiredVariables: {
      type: [String],
      default: [],
    },
    status: {
      type: String,
      enum: ['draft', 'published'],
      default: 'published',
    },
    version: {
      type: Number,
      default: 1,
    },
    isSystem: {
      type: Boolean,
      default: false,
    },
    versions: {
      type: [emailTemplateVersionSchema],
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
