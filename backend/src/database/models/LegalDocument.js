import mongoose from 'mongoose';

export const LEGAL_SLUGS = [
  'privacy-policy',
  'terms',
  'recording-policy',
  'cookie-policy',
  'data-deletion',
  'acceptable-use',
  'contact',
];

const legalSectionSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, trim: true, maxlength: 100 },
    heading: { type: String, required: true, trim: true, maxlength: 200 },
    body: { type: String, required: true, maxlength: 12000 },
  },
  { _id: false }
);

const legalDocumentSchema = new mongoose.Schema(
  {
    slug: {
      type: String,
      enum: LEGAL_SLUGS,
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    summary: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1000,
    },
    version: {
      type: String,
      required: true,
      trim: true,
      maxlength: 40,
    },
    sections: {
      type: [legalSectionSchema],
      default: [],
    },
    effectiveDate: {
      type: Date,
      required: true,
    },
    lastUpdatedDate: {
      type: Date,
      required: true,
    },
    status: {
      type: String,
      enum: ['draft', 'published', 'archived'],
      default: 'published',
      index: true,
    },
    isPublished: {
      type: Boolean,
      default: true,
      index: true,
    },
    changeNote: {
      type: String,
      trim: true,
      maxlength: 400,
      default: '',
    },
    publishedAt: {
      type: Date,
      default: null,
    },
    updatedByUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

legalDocumentSchema.index({ slug: 1, version: 1 }, { unique: true });
legalDocumentSchema.index({ slug: 1, isPublished: 1, publishedAt: -1 });

export const LegalDocument = mongoose.model('LegalDocument', legalDocumentSchema);
