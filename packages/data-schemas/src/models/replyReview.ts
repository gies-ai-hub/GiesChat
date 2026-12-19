import { Model } from 'mongoose';
import type { IReplyReview } from '~/types';
import replyReviewSchema from '~/schema/replyReview';

export function createReplyReviewModel(mongoose: typeof import('mongoose')): Model<IReplyReview> {
  return (
    mongoose.models.ReplyReview || mongoose.model<IReplyReview>('ReplyReview', replyReviewSchema)
  );
}
