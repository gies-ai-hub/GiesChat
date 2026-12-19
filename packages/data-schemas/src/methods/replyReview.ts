import type { Model } from 'mongoose';
import type { IMessage, ReplyReview, IReplyReview, IConversation, AgentReplyRow } from '~/types';

export type ReplyReviewInput = Omit<
  ReplyReview,
  'user' | 'verdict' | 'reasons' | 'why' | 'reviewedAt'
> & { user: string };

export type ReplyVerdictInput = Pick<ReplyReview, 'verdict' | 'reasons' | 'why'>;

export interface ReplyReviewMethods {
  /** Finished, non-error AI replies in these users' own conversations with these agents, newest first. */
  findAgentReplies(params: {
    users: string[];
    agentIds: string[];
    limit: number;
  }): Promise<AgentReplyRow[]>;
  findReplyReviews(user: string): Promise<Pick<IReplyReview, 'messageId' | 'verdict'>[]>;
  getReplyReview(user: string, messageId: string): Promise<IReplyReview | null>;
  /** The first review anyone made of this reply, so later testers see the same rival answer. */
  findFirstReplyReview(messageId: string): Promise<IReplyReview | null>;
  /** Creates the review once; a second call (or a race) returns the first one. */
  createReplyReview(input: ReplyReviewInput): Promise<IReplyReview>;
  setReplyVerdict(
    user: string,
    messageId: string,
    verdict: ReplyVerdictInput,
  ): Promise<IReplyReview | null>;
  clearReplyVerdict(user: string, messageId: string): Promise<IReplyReview | null>;
}

export function createReplyReviewMethods(mongoose: typeof import('mongoose')): ReplyReviewMethods {
  const reviews = () => mongoose.models.ReplyReview as Model<IReplyReview>;

  async function findAgentReplies({
    users,
    agentIds,
    limit,
  }: {
    users: string[];
    agentIds: string[];
    limit: number;
  }): Promise<AgentReplyRow[]> {
    if (agentIds.length === 0 || users.length === 0) {
      return [];
    }
    const user = { $in: users };
    const Conversation = mongoose.models.Conversation as Model<IConversation>;
    const Message = mongoose.models.Message as Model<IMessage>;
    const conversations = await Conversation.find(
      { user, agent_id: { $in: agentIds } },
      { conversationId: 1, agent_id: 1 },
    ).lean<Pick<IConversation, 'conversationId' | 'agent_id'>[]>();
    const agentOf = new Map(conversations.map((c) => [c.conversationId, c.agent_id ?? '']));
    if (agentOf.size === 0) {
      return [];
    }
    const messages = await Message.find(
      {
        user,
        conversationId: { $in: [...agentOf.keys()] },
        isCreatedByUser: false,
        unfinished: { $ne: true },
        error: { $ne: true },
      },
      { user: 1, messageId: 1, conversationId: 1, createdAt: 1 },
    )
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean<Pick<IMessage, 'user' | 'messageId' | 'conversationId' | 'createdAt'>[]>();
    return messages.map((message) => ({
      user: String(message.user ?? ''),
      messageId: message.messageId,
      conversationId: message.conversationId ?? '',
      agentId: agentOf.get(message.conversationId ?? '') ?? '',
      createdAt: message.createdAt ?? new Date(0),
    }));
  }

  async function findReplyReviews(
    user: string,
  ): Promise<Pick<IReplyReview, 'messageId' | 'verdict'>[]> {
    return reviews()
      .find({ user }, { messageId: 1, verdict: 1 })
      .lean<Pick<IReplyReview, 'messageId' | 'verdict'>[]>();
  }

  async function getReplyReview(user: string, messageId: string): Promise<IReplyReview | null> {
    return reviews().findOne({ user, messageId }).lean<IReplyReview>();
  }

  async function findFirstReplyReview(messageId: string): Promise<IReplyReview | null> {
    // ponytail: no index leads with messageId; the collection holds one row per pick, add one past ~10K
    return reviews().findOne({ messageId }).sort({ createdAt: 1 }).lean<IReplyReview>();
  }

  async function createReplyReview(input: ReplyReviewInput): Promise<IReplyReview> {
    const { user, messageId, ...rest } = input;
    const review = await reviews()
      .findOneAndUpdate(
        { user, messageId },
        { $setOnInsert: rest },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      )
      .lean<IReplyReview>();
    if (review == null) {
      throw new Error('Review was not saved');
    }
    return review;
  }

  async function setReplyVerdict(
    user: string,
    messageId: string,
    { verdict, reasons, why }: ReplyVerdictInput,
  ): Promise<IReplyReview | null> {
    return reviews()
      .findOneAndUpdate(
        { user, messageId },
        why
          ? { $set: { verdict, reasons, why, reviewedAt: new Date() } }
          : { $set: { verdict, reasons, reviewedAt: new Date() }, $unset: { why: 1 } },
        { new: true },
      )
      .lean<IReplyReview>();
  }

  async function clearReplyVerdict(user: string, messageId: string): Promise<IReplyReview | null> {
    return reviews()
      .findOneAndUpdate(
        { user, messageId },
        { $set: { verdict: null, reasons: [], reviewedAt: null }, $unset: { why: 1 } },
        { new: true },
      )
      .lean<IReplyReview>();
  }

  return {
    findAgentReplies,
    findReplyReviews,
    getReplyReview,
    findFirstReplyReview,
    createReplyReview,
    setReplyVerdict,
    clearReplyVerdict,
  };
}
