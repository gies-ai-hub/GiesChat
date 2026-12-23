import { Model } from 'mongoose';
import type { IMailingMember, IPendingUpdate, IUpdateSend } from '~/types';
import { mailingMemberSchema, pendingUpdateSchema, updateSendSchema } from '~/schema/update';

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

export function createMailingMemberModel(
  mongoose: typeof import('mongoose'),
): Model<IMailingMember> {
  return (
    mongoose.models.MailingMember ||
    mongoose.model<IMailingMember>('MailingMember', mailingMemberSchema)
  );
}
