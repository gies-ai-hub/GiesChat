import { Schema } from 'mongoose';
import { REVIEW_VERDICTS } from 'librechat-data-provider';
import type { IReplyReview } from '~/types';

const turnSchema = new Schema(
  {
    question: { type: String, default: '' },
    reply: { type: String, default: '' },
    searches: { type: [{ query: String, output: String, _id: false }], default: [] },
    askedAt: Date,
  },
  { _id: false },
);

const replyReviewSchema: Schema<IReplyReview> = new Schema<IReplyReview>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    messageId: { type: String, required: true },
    conversationId: { type: String, required: true },
    agentId: { type: String, required: true },
    giesModel: { type: String, required: true },
    rivalModel: { type: String, required: true },
    rivalReply: { type: String, required: true },
    giesSide: { type: String, enum: ['A', 'B'], required: true },
    verdict: { type: String, enum: [...REVIEW_VERDICTS, null], default: null },
    reasons: { type: [String], default: [] },
    why: String,
    turns: { type: [turnSchema], default: [] },
    instructions: { type: String, default: '' },
    documents: { type: [String], default: [] },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

replyReviewSchema.index({ user: 1, messageId: 1 }, { unique: true });

export default replyReviewSchema;
