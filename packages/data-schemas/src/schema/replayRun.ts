import { Schema } from 'mongoose';
import type { IReplayRun } from '~/types';

const replayRunSchema: Schema<IReplayRun> = new Schema<IReplayRun>(
  {
    reportId: { type: String, required: true },
    startedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    status: {
      type: String,
      enum: ['running', 'reproduced', 'not_reproduced', 'stopped', 'failed'],
      default: 'running',
    },
    actions: { type: [{ at: Date, text: String, _id: false }], default: [] },
    steps: {
      type: [
        {
          index: Number,
          result: { type: String, enum: ['done', 'failed_again', 'passed_now', 'not_reached'] },
          note: String,
          _id: false,
        },
      ],
      default: [],
    },
    screenshot: String,
    verdict: { reproduced: Boolean, summary: String, evidence: String },
    error: String,
    usage: {
      inputTokens: { type: Number, default: 0 },
      outputTokens: { type: Number, default: 0 },
      cacheReadTokens: { type: Number, default: 0 },
      cacheWriteTokens: { type: Number, default: 0 },
      costUsd: { type: Number, default: 0 },
    },
    startedAt: { type: Date, required: true },
    finishedAt: Date,
  },
  { timestamps: true },
);

replayRunSchema.index({ reportId: 1, createdAt: -1 });
replayRunSchema.index({ status: 1 });

export default replayRunSchema;
