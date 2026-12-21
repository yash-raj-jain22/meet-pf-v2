import mongoose from 'mongoose';

const ownerProfileSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
    },
    displayAlias: {
      type: String,
      trim: true,
      maxlength: 80,
      default: 'Platform Owner',
    },
    securityLevel: {
      type: String,
      enum: ['standard', 'strict'],
      default: 'strict',
    },
    requireRecentAuthMinutes: {
      type: Number,
      min: 5,
      max: 120,
      default: 15,
    },
    requireMfaForGhostActivation: {
      type: Boolean,
      default: true,
    },
    requireMfaForEmergencyActions: {
      type: Boolean,
      default: true,
    },
    ghostSessionMaxMinutes: {
      type: Number,
      min: 15,
      max: 480,
      default: 240,
    },
    lastGhostActivatedAt: {
      type: Date,
      default: null,
    },
    lastReauthAt: {
      type: Date,
      default: null,
    },
    status: {
      type: String,
      enum: ['active', 'locked'],
      default: 'active',
    },
  },
  { timestamps: true }
);

export const OwnerProfile = mongoose.model('OwnerProfile', ownerProfileSchema);
