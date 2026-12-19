import type { Document, Types } from 'mongoose';
import type { ReviewReason, ReviewVerdict } from 'librechat-data-provider';

export type ReplyReviewSearch = { query: string; output: string };

/** One Gies turn as it stood when the review was made, so a deleted chat leaves the row readable. */
export type ReplyReviewTurn = {
  question: string;
  reply: string;
  searches: ReplyReviewSearch[];
  askedAt: Date;
};

export type ReplyReview = {
  user: Types.ObjectId;
  messageId: string;
  conversationId: string;
  agentId: string;
  giesModel: string;
  rivalModel: string;
  rivalReply: string;
  giesSide: 'A' | 'B';
  verdict: ReviewVerdict | null;
  reasons: ReviewReason[];
  why?: string;
  turns: ReplyReviewTurn[];
  instructions: string;
  documents: string[];
  reviewedAt?: Date | null;
};

export type IReplyReview = ReplyReview &
  Document & { _id: Types.ObjectId; createdAt?: Date; updatedAt?: Date };

/** A Gies reply in one of the tester's own conversations. */
export type AgentReplyRow = {
  /** Whose conversation the reply is in. */
  user: string;
  messageId: string;
  conversationId: string;
  agentId: string;
  createdAt: Date;
};
