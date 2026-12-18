import mongoose from 'mongoose';

const legalSettingsSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      default: 'default',
      unique: true,
      index: true,
    },
    applicationName: {
      type: String,
      trim: true,
      maxlength: 120,
      default: 'Meridian',
    },
    legalEntityName: {
      type: String,
      trim: true,
      maxlength: 180,
      default: '[OWNER_OR_LEGAL_ENTITY_NAME]',
    },
    contactEmail: {
      type: String,
      trim: true,
      maxlength: 160,
      default: '[CONTACT_EMAIL@EXAMPLE.COM]',
    },
    privacyEmail: {
      type: String,
      trim: true,
      maxlength: 160,
      default: '[PRIVACY_EMAIL@EXAMPLE.COM]',
    },
    supportEmail: {
      type: String,
      trim: true,
      maxlength: 160,
      default: '[SUPPORT_EMAIL@EXAMPLE.COM]',
    },
    countryOfOperation: {
      type: String,
      trim: true,
      maxlength: 140,
      default: '[COUNTRY_OF_OPERATION]',
    },
    governingLaw: {
      type: String,
      trim: true,
      maxlength: 200,
      default: '[GOVERNING_LAW_AND_JURISDICTION]',
    },
    updatedByUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

export const LegalSettings = mongoose.model('LegalSettings', legalSettingsSchema);
