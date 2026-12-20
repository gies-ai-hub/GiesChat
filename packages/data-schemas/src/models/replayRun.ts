import { Model } from 'mongoose';
import type { IReplayRun } from '~/types';
import replayRunSchema from '~/schema/replayRun';

export function createReplayRunModel(mongoose: typeof import('mongoose')): Model<IReplayRun> {
  return mongoose.models.ReplayRun || mongoose.model<IReplayRun>('ReplayRun', replayRunSchema);
}
