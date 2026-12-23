import type { Document, Types } from 'mongoose';

/** A shipped change waiting for the next "What's new in GiesChat" email. */
export type PendingUpdate = {
  title: string;
  body: string;
  /** Tagged "Faculty" in the version that goes to everyone. */
  faculty: boolean;
  commit?: string;
};

export type IPendingUpdate = PendingUpdate &
  Document & { _id: Types.ObjectId; createdAt?: Date; updatedAt?: Date };

/** One person's copy of one update email, so a send can resume and retry its failures. */
export type UpdateSend = {
  updateId: string;
  user?: Types.ObjectId;
  email: string;
  audience: 'faculty' | 'all';
  status: 'sent' | 'failed';
  error?: string;
  sentAt: Date;
};

export type IUpdateSend = UpdateSend & Document & { _id: Types.ObjectId };

/** One person on the update-email mailing list, refreshed weekly and before every send. */
export type MailingMember = {
  user: Types.ObjectId;
  email: string;
  name?: string;
  joinedAt?: Date;
  /** Uses the agent dashboard, so update emails reach them first. */
  dashboard: boolean;
  /** The newest update email they got; missing until their first one. */
  lastUpdate?: { id: string; at: Date };
  syncedAt: Date;
};

export type IMailingMember = MailingMember & Document & { _id: Types.ObjectId };
