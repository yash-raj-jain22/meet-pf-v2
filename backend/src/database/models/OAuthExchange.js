import mongoose from 'mongoose';

const oauthExchangeSchema = new mongoose.Schema(
  {
    codeHash: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    kind: {
      type: String,
      enum: ['session', 'linking', 'consent', 'error'],
      required: true,
    },
    encryptedPayload: {
      type: String,
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: { expireAfterSeconds: 0 },
    },
  },
  { timestamps: true }
);

export const OAuthExchange =
  mongoose.models.OAuthExchange || mongoose.model('OAuthExchange', oauthExchangeSchema);
