import mongoose from 'mongoose';

const securityEventSchema = new mongoose.Schema(
  {
    eventType: {
      type: String,
      enum: [
        'suspicious_login',
        'failed_auth',
        'account_compromise_indicator',
        'abuse_report',
        'session_revoked',
        'admin_action',
        'emergency_op',
        'unauthorized_ws',
        'privilege_escalation_attempt',
      ],
      required: true,
      index: true,
    },
    severity: {
      type: String,
      enum: ['low', 'medium', 'high', 'critical'],
      default: 'medium',
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    email: {
      type: String,
      default: '',
      lowercase: true,
    },
    meetingCode: {
      type: String,
      default: '',
      lowercase: true,
      index: true,
    },
    ipAddress: {
      type: String,
      default: '',
    },
    userAgent: {
      type: String,
      default: '',
      maxlength: 400,
    },
    summary: {
      type: String,
      required: true,
      maxlength: 400,
    },
    details: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    acknowledgedAt: {
      type: Date,
      default: null,
    },
    acknowledgedByUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

securityEventSchema.index({ createdAt: -1 });
securityEventSchema.index({ severity: 1, createdAt: -1 });

export const SecurityEvent = mongoose.model('SecurityEvent', securityEventSchema);
