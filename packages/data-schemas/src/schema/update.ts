import { Schema } from 'mongoose';
import type { IPendingUpdate, IUpdateSend } from '~/types';

export const pendingUpdateSchema: Schema<IPendingUpdate> = new Schema<IPendingUpdate>(
  {
    title: { type: String, required: true },
    body: { type: String, required: true },
    faculty: { type: Boolean, default: false },
    commit: String,
  },
  { timestamps: true },
);

export const updateSendSchema: Schema<IUpdateSend> = new Schema<IUpdateSend>({
  updateId: { type: String, required: true },
  user: { type: Schema.Types.ObjectId, ref: 'User' },
  email: { type: String, required: true },
  audience: { type: String, enum: ['faculty', 'all'], required: true },
  status: { type: String, enum: ['sent', 'failed'], required: true },
  error: String,
  sentAt: { type: Date, required: true },
});

updateSendSchema.index({ updateId: 1, email: 1 }, { unique: true });
