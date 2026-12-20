import { Model } from 'mongoose';
import type { IPendingUpdate, IUpdateSend } from '~/types';
import { pendingUpdateSchema, updateSendSchema } from '~/schema/update';

export function createPendingUpdateModel(
  mongoose: typeof import('mongoose'),
): Model<IPendingUpdate> {
  return (
    mongoose.models.PendingUpdate ||
    mongoose.model<IPendingUpdate>('PendingUpdate', pendingUpdateSchema)
  );
}

export function createUpdateSendModel(mongoose: typeof import('mongoose')): Model<IUpdateSend> {
  return mongoose.models.UpdateSend || mongoose.model<IUpdateSend>('UpdateSend', updateSendSchema);
}
