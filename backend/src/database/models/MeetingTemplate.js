import mongoose from 'mongoose';
import { ACCESS_POLICY, SCREEN_SHARE_POLICY } from '../../constants/index.js';

const meetingTemplateSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 300,
      default: '',
    },
    presetKey: {
      type: String,
      enum: ['standard', 'private', 'presentation', 'custom'],
      default: 'custom',
    },
    isDefault: {
      type: Boolean,
      default: false,
    },
    settings: {
      accessPolicy: {
        type: String,
        enum: Object.values(ACCESS_POLICY),
        default: ACCESS_POLICY.OPEN,
      },
      waitingRoomEnabled: { type: Boolean, default: false },
      joinBeforeHost: { type: Boolean, default: true },
      muteOnEntry: { type: Boolean, default: false },
      defaultVideoOn: { type: Boolean, default: true },
      screenShareMode: {
        type: String,
        enum: Object.values(SCREEN_SHARE_POLICY),
        default: SCREEN_SHARE_POLICY.EVERYONE,
      },
      defaultLayout: {
        type: String,
        enum: ['auto', 'gallery', 'speaker'],
        default: 'auto',
      },
      chatEnabled: { type: Boolean, default: true },
      allowPrivateChat: { type: Boolean, default: true },
    },
  },
  { timestamps: true }
);

meetingTemplateSchema.index({ userId: 1, presetKey: 1, createdAt: 1 });

export const MeetingTemplate = mongoose.model('MeetingTemplate', meetingTemplateSchema);
