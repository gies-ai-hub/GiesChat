import { z } from 'zod';
import { logger } from '@librechat/data-schemas';
import {
  verdictFor,
  reasonsFor,
  ResourceType,
  REVIEW_PICKS,
  PermissionBits,
  REVIEW_WHY_MAX,
  replaceSpecialVars,
  REVIEW_RIVAL_MODEL,
  COURSE_AGENT_PROVIDER,
} from 'librechat-data-provider';
import type {
  ReviewReason,
  AdminReviewCard,
  AdminReviewQueue,
  AdminReviewSaved,
} from 'librechat-data-provider';
import type {
  IUser,
  IAgent,
  IMessage,
  IReplyReview,
  IConversation,
  ReplyReviewTurn,
  ReplyReviewInput,
  ReplyVerdictInput,
  ReplyReviewSearch,
  AgentReplyRow,
} from '@librechat/data-schemas';
import type { Response } from 'express';
import type { ServerRequest } from '~/types/http';
import type { AdminUsageDeps } from './usage';
import type { TestModelTurn, ModelTestEndpoint } from './modelTest';
import { buildTestSystemPrompt, formatPassages } from './modelTest';
import { splitAgentDocuments } from '~/agents/resources';
import { extractFileContext } from '~/files/context';
import { countTokens } from '~/utils/tokenizer';
import { transcriptText } from './transcripts';

/** Replies read per queue request; a tester's own chats stay well under this. */
const REPLY_LIMIT = 500;
/** Cards sent per queue request; the tab asks again once these are done. */
const QUEUE_SIZE = 50;
/** Turns kept with a review: the compared one and up to four before it. */
const MAX_TURNS = 5;
const AGENT_LINKS = 5;
/** Gies conversations run in Chicago; the prompt's date is pinned to the conversation's start. */
const TIMEZONE = 'America/Chicago';

type ChainMessage = Pick<
  IMessage,
  'messageId' | 'parentMessageId' | 'isCreatedByUser' | 'text' | 'content' | 'createdAt'
>;

type ToolCallPart = {
  type?: string;
  tool_call?: { name?: string; args?: unknown; output?: unknown };
};

export interface ReviewDeps
  extends Pick<
    AdminUsageDeps,
    | 'findAgents'
    | 'findAccessibleResources'
    | 'getAgent'
    | 'getFiles'
    | 'searchDocuments'
    | 'grantAgentAccess'
  > {
  /** Who may review: `test:features` holders. */
  canReview: (user: IUser) => Promise<boolean>;
  /** Every `test:features` holder's user id. */
  listTesterIds: () => Promise<string[]>;
  /**
   * Sample-course agents whose replies, from any tester, every tester reviews. Testers are given
   * chat access to them so the shared set grows as they ask.
   */
  sharedAgentIds: string[];
  getConvo: (user: string, conversationId: string) => Promise<IConversation | null>;
  getMessages: (filter: Record<string, unknown>, select?: string) => Promise<IMessage[]>;
  findAgentReplies: (params: {
    users: string[];
    agentIds: string[];
    limit: number;
  }) => Promise<AgentReplyRow[]>;
  findReplyReviews: (user: string) => Promise<Pick<IReplyReview, 'messageId' | 'verdict'>[]>;
  getReplyReview: (user: string, messageId: string) => Promise<IReplyReview | null>;
  findFirstReplyReview: (messageId: string) => Promise<IReplyReview | null>;
  createReplyReview: (input: ReplyReviewInput) => Promise<IReplyReview>;
  setReplyVerdict: (
    user: string,
    messageId: string,
    verdict: ReplyVerdictInput,
  ) => Promise<IReplyReview | null>;
  clearReplyVerdict: (user: string, messageId: string) => Promise<IReplyReview | null>;
  resolveModelTestEndpoint: () => Promise<ModelTestEndpoint | null>;
  askTestModel: (
    params: Parameters<AdminUsageDeps['askTestModel']>[0] & { history?: TestModelTurn[] },
  ) => ReturnType<AdminUsageDeps['askTestModel']>;
  /** Random by default; tests pin it. */
  pickGiesSide?: () => 'A' | 'B';
}

type ReviewHandler = (req: ServerRequest, res: Response) => Promise<Response>;

const messageIdOf = (req: ServerRequest): string =>
  String((req.params as { messageId?: unknown }).messageId ?? '');

const reviewSchema = z
  .object({
    pick: z.enum(REVIEW_PICKS),
    reasons: z.array(z.string()).max(6).default([]),
    why: z.string().trim().max(REVIEW_WHY_MAX).optional(),
  })
  .refine(
    ({ pick, reasons }) => reasons.every((r) => reasonsFor(pick).includes(r as ReviewReason)),
    {
      message: 'Those reasons do not fit that pick',
    },
  )
  .refine(({ reasons, why }) => reasons.length > 0 || Boolean(why), {
    message: 'Tap a reason or type one',
  });

/** The `file_search` calls an AI message made, with what each one found. */
export function searchesOf(message: Pick<IMessage, 'content'>): ReplyReviewSearch[] {
  const parts = (message.content ?? []) as ToolCallPart[];
  return parts
    .filter((part) => part?.type === 'tool_call' && part.tool_call?.name === 'file_search')
    .map(({ tool_call }) => {
      const args = tool_call?.args;
      let query = '';
      try {
        const parsed = (typeof args === 'string' ? JSON.parse(args) : args) as { query?: unknown };
        query = typeof parsed?.query === 'string' ? parsed.query : '';
      } catch {
        query = '';
      }
      return { query, output: typeof tool_call?.output === 'string' ? tool_call.output : '' };
    });
}

/**
 * The compared turn and up to `max - 1` before it, oldest first, by walking parents from the AI
 * message (so an edited branch keeps its own history). `null` when the reply answers no question.
 */
export function turnsFor(
  messages: ChainMessage[],
  messageId: string,
  max: number = MAX_TURNS,
): ReplyReviewTurn[] | null {
  const byId = new Map(messages.map((message) => [message.messageId, message]));
  const turns: ReplyReviewTurn[] = [];
  let reply = byId.get(messageId);
  while (reply != null && reply.isCreatedByUser !== true && turns.length < max) {
    const question = byId.get(reply.parentMessageId ?? '');
    if (question?.isCreatedByUser !== true) {
      break;
    }
    turns.push({
      question: transcriptText(question),
      reply: transcriptText(reply),
      searches: searchesOf(reply),
      askedAt: question.createdAt ?? new Date(0),
    });
    reply = byId.get(question.parentMessageId ?? '');
  }
  return turns.length > 0 ? turns.reverse() : null;
}

const historyOf = (turns: ReplyReviewTurn[]): TestModelTurn[] =>
  turns.slice(0, -1).flatMap((turn) => [
    { role: 'user' as const, content: turn.question },
    { role: 'assistant' as const, content: turn.reply },
  ]);

function toCard(review: IReplyReview, agentName: string): AdminReviewCard {
  const last = review.turns[review.turns.length - 1];
  const gies = last?.reply ?? '';
  return {
    messageId: review.messageId,
    conversationId: review.conversationId,
    agentId: review.agentId,
    agentName,
    askedAt: new Date(last?.askedAt ?? 0).toISOString(),
    question: last?.question ?? '',
    answers:
      review.giesSide === 'A'
        ? { A: gies, B: review.rivalReply }
        : { A: review.rivalReply, B: gies },
  };
}

/**
 * The Testing tab: a tester's own Gies replies, plus every tester's replies on the sample-course
 * agents, each compared blind against GPT-6.2 Sol answering the same question with the same prompt
 * and documents. Every route is for `test:features` holders; a reply is read only from the
 * caller's own conversations or, on a sample-course agent, from another tester's. All testers
 * share one Sol answer per reply, so their picks are comparable.
 */
export function createReviewHandlers(deps: ReviewDeps): {
  getQueue: ReviewHandler;
  getCard: ReviewHandler;
  saveReview: ReviewHandler;
  undoReview: ReviewHandler;
} {
  const pickGiesSide = deps.pickGiesSide ?? (() => (Math.random() < 0.5 ? 'A' : 'B'));

  /** The caller when they hold `test:features`; otherwise the response is already sent. */
  async function tester(req: ServerRequest, res: Response): Promise<IUser | null> {
    const caller = req.user;
    if (caller == null) {
      res.status(401).json({ error: 'Unauthorized' });
      return null;
    }
    if (!(await deps.canReview(caller))) {
      res.status(403).json({ error: 'Only testers can review replies' });
      return null;
    }
    return caller;
  }

  const giesAgents = () =>
    deps.findAgents({ provider: COURSE_AGENT_PROVIDER }, ['_id', 'id', 'name']);
  const sharedIds = new Set(deps.sharedAgentIds);

  /** Other testers' replies on the sample-course agents; students' chats never qualify. */
  async function sharedReplies(callerId: string, shared: IAgent[]): Promise<AgentReplyRow[]> {
    if (shared.length === 0) {
      return [];
    }
    const testers = (await deps.listTesterIds()).filter((id) => id !== callerId);
    return deps.findAgentReplies({
      users: testers,
      agentIds: shared.map((agent) => agent.id),
      limit: REPLY_LIMIT,
    });
  }

  /**
   * Viewer access to the sample-course agents a tester can't open yet, so the "ask it" link works.
   * ponytail: granted while listing the queue; a failure only costs the link, never the queue.
   */
  async function giveChatAccess(callerId: string, shared: IAgent[], open: Set<string>) {
    await Promise.all(
      shared
        .filter((agent) => !open.has(String(agent._id)))
        .map((agent) =>
          deps
            .grantAgentAccess({ userId: callerId, agentDbId: agent._id, role: 'viewer' })
            .then(() => open.add(String(agent._id)))
            .catch((error) => logger.warn('[adminReview] sample agent access failed:', error)),
        ),
    );
  }

  async function getQueue(req: ServerRequest, res: Response): Promise<Response> {
    const caller = await tester(req, res);
    if (caller == null) {
      return res;
    }
    try {
      const callerId = String(caller._id);
      const agents = await giesAgents();
      const shared = agents.filter((agent) => sharedIds.has(agent.id));
      const [own, others, reviews, viewable] = await Promise.all([
        deps.findAgentReplies({
          users: [callerId],
          agentIds: agents.map((agent) => agent.id),
          limit: REPLY_LIMIT,
        }),
        sharedReplies(callerId, shared),
        deps.findReplyReviews(callerId),
        deps.findAccessibleResources({
          userId: callerId,
          role: caller.role,
          resourceType: ResourceType.AGENT,
          requiredPermissions: PermissionBits.VIEW,
        }),
      ]);
      const replies = [...own, ...others].sort(
        (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
      );
      const done = new Set(reviews.filter((r) => r.verdict != null).map((r) => r.messageId));
      const nameOf = new Map(agents.map((agent) => [agent.id, agent.name ?? '']));
      const open = new Set(viewable.map(String));
      await giveChatAccess(callerId, shared, open);
      const body: AdminReviewQueue = {
        items: replies
          .filter((reply) => !done.has(reply.messageId))
          .slice(0, QUEUE_SIZE)
          .map((reply) => ({
            messageId: reply.messageId,
            conversationId: reply.conversationId,
            agentId: reply.agentId,
            agentName: nameOf.get(reply.agentId) ?? '',
            askedAt: reply.createdAt.toISOString(),
            shared: reply.user !== callerId,
          })),
        total: replies.length,
        reviewed: replies.filter((reply) => done.has(reply.messageId)).length,
        agents: [
          ...shared,
          ...agents.filter((agent) => open.has(String(agent._id)) && !sharedIds.has(agent.id)),
        ]
          .slice(0, AGENT_LINKS)
          .map((agent) => ({ id: agent.id, name: agent.name ?? '' })),
      };
      return res.status(200).json(body);
    } catch (error) {
      logger.error('[adminReview] getQueue error:', error);
      return res.status(500).json({ error: 'Failed to load replies to review' });
    }
  }

  /** The card, with the agent's documents as they are now, so the tester can open one to check an answer. */
  async function cardFor(review: IReplyReview, agent: IAgent | null): Promise<AdminReviewCard> {
    const fileIds = agent?.tool_resources?.context?.file_ids ?? [];
    const files =
      fileIds.length > 0
        ? ((await deps.getFiles({ file_id: { $in: fileIds } }, null, {
            file_id: 1,
            filename: 1,
            metadata: 1,
          })) ?? [])
        : [];
    return {
      ...toCard(review, agent?.name ?? ''),
      documents: files.map((file) => ({
        fileId: file.file_id,
        name: file.filename ?? '',
        textOnly: !file.metadata?.original && !file.metadata?.sourceUrl,
      })),
    };
  }

  /** The agent's prompt and documents as a real run would give them, for the rival. */
  async function rivalPrompt(
    req: ServerRequest,
    caller: IUser,
    agent: IAgent,
    turns: ReplyReviewTurn[],
  ): Promise<{ system: string; instructions: string; documents: string[] }> {
    const fileIds = agent.tool_resources?.context?.file_ids ?? [];
    const files =
      fileIds.length > 0
        ? ((await deps.getFiles({ file_id: { $in: fileIds } }, null, {
            file_id: 1,
            filename: 1,
            source: 1,
            text: 1,
            embedded: 1,
          })) ?? [])
        : [];
    const { inline, searchable } = splitAgentDocuments(files);
    const inlineContext =
      (await extractFileContext({
        attachments: inline,
        req,
        tokenCountFn: (text) => countTokens(text),
      })) ?? '';
    const passages =
      searchable.length > 0
        ? await deps.searchDocuments({
            userId: String(caller._id),
            agentId: agent.id,
            fileIds: searchable.map((file) => file.file_id),
            query: turns[turns.length - 1].question,
          })
        : '';
    const instructions = replaceSpecialVars({
      text: agent.instructions ?? '',
      user: null,
      now: turns[0].askedAt,
      timezone: TIMEZONE,
    });
    return {
      system: buildTestSystemPrompt(instructions, inlineContext, formatPassages(passages)),
      instructions,
      documents: files.map((file) => file.filename ?? ''),
    };
  }

  async function getCard(req: ServerRequest, res: Response): Promise<Response> {
    const caller = await tester(req, res);
    if (caller == null) {
      return res;
    }
    const callerId = String(caller._id);
    const messageId = messageIdOf(req);
    try {
      const existing = await deps.getReplyReview(callerId, messageId);
      if (existing != null) {
        const agent = await deps.getAgent({ id: existing.agentId });
        return res.status(200).json(await cardFor(existing, agent));
      }
      const owners = sharedIds.size > 0 ? [callerId, ...(await deps.listTesterIds())] : [callerId];
      const [reply] = await deps.getMessages(
        { user: { $in: owners }, messageId, isCreatedByUser: false },
        'user messageId conversationId',
      );
      const owner = String(reply?.user ?? '');
      const convo = reply?.conversationId ? await deps.getConvo(owner, reply.conversationId) : null;
      const agent = convo?.agent_id ? await deps.getAgent({ id: convo.agent_id }) : null;
      if (
        reply == null ||
        agent?.provider !== COURSE_AGENT_PROVIDER ||
        (owner !== callerId && !sharedIds.has(agent.id))
      ) {
        return res.status(404).json({ error: 'That Gies reply was not found' });
      }
      const first = await deps.findFirstReplyReview(messageId);
      if (first != null) {
        const review = await deps.createReplyReview({
          user: callerId,
          messageId,
          conversationId: first.conversationId,
          agentId: first.agentId,
          giesModel: first.giesModel,
          rivalModel: first.rivalModel,
          rivalReply: first.rivalReply,
          giesSide: pickGiesSide(),
          turns: first.turns,
          instructions: first.instructions,
          documents: first.documents,
        });
        return res.status(200).json(await cardFor(review, agent));
      }
      const messages = await deps.getMessages(
        { user: owner, conversationId: reply.conversationId },
        'messageId parentMessageId isCreatedByUser text content createdAt',
      );
      const turns = turnsFor(messages, messageId);
      if (turns == null) {
        return res.status(404).json({ error: 'That reply answers no question' });
      }
      const endpoint = await deps.resolveModelTestEndpoint();
      if (endpoint == null || !endpoint.models.includes(REVIEW_RIVAL_MODEL)) {
        return res.status(503).json({ error: 'The comparison model is not available' });
      }
      const prompt = await rivalPrompt(req, caller, agent, turns);
      const rival = await deps.askTestModel({
        endpoint,
        model: REVIEW_RIVAL_MODEL,
        system: prompt.system,
        question: turns[turns.length - 1].question,
        history: historyOf(turns),
      });
      if (rival.error != null || !rival.text.trim()) {
        return res
          .status(502)
          .json({ error: rival.error ?? 'The comparison model gave no answer' });
      }
      // ponytail: the agent's model now, not at reply time; they differ only across a checkpoint switch
      const review = await deps.createReplyReview({
        user: callerId,
        messageId,
        conversationId: reply.conversationId ?? '',
        agentId: agent.id,
        giesModel: agent.model ?? '',
        rivalModel: REVIEW_RIVAL_MODEL,
        rivalReply: rival.text,
        giesSide: pickGiesSide(),
        turns,
        instructions: prompt.instructions,
        documents: prompt.documents,
      });
      return res.status(200).json(await cardFor(review, agent));
    } catch (error) {
      logger.error('[adminReview] getCard error:', error);
      return res.status(500).json({ error: 'Failed to load the comparison' });
    }
  }

  async function saveReview(req: ServerRequest, res: Response): Promise<Response> {
    const caller = await tester(req, res);
    if (caller == null) {
      return res;
    }
    const parsed = reviewSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid review' });
    }
    try {
      const callerId = String(caller._id);
      const messageId = messageIdOf(req);
      const review = await deps.getReplyReview(callerId, messageId);
      if (review == null) {
        return res.status(404).json({ error: 'Load the comparison before saving a pick' });
      }
      const { pick, reasons, why } = parsed.data;
      await deps.setReplyVerdict(callerId, messageId, {
        verdict: verdictFor(pick, review.giesSide),
        reasons: reasons as ReviewReason[],
        why: why || undefined,
      });
      const body: AdminReviewSaved = { giesSide: review.giesSide, rivalModel: review.rivalModel };
      return res.status(200).json(body);
    } catch (error) {
      logger.error('[adminReview] saveReview error:', error);
      return res.status(500).json({ error: 'Failed to save the pick' });
    }
  }

  async function undoReview(req: ServerRequest, res: Response): Promise<Response> {
    const caller = await tester(req, res);
    if (caller == null) {
      return res;
    }
    try {
      const cleared = await deps.clearReplyVerdict(String(caller._id), messageIdOf(req));
      return cleared == null
        ? res.status(404).json({ error: 'That pick was not found' })
        : res.status(204).end();
    } catch (error) {
      logger.error('[adminReview] undoReview error:', error);
      return res.status(500).json({ error: 'Failed to undo the pick' });
    }
  }

  return { getQueue, getCard, saveReview, undoReview };
}
