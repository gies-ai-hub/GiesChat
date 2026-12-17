import { logger } from '@librechat/data-schemas';
import type {
  AdminTranscriptSource,
  AdminTranscriptMessage,
  AdminTranscriptConversation,
} from 'librechat-data-provider';
import type {
  IUser,
  IAgent,
  IMessage,
  AgentConversationRow,
  AgentConversationQuery,
} from '@librechat/data-schemas';
import type { Response } from 'express';
import type { ServerRequest } from '~/types/http';
import type { AdminUsageDeps } from './usage';
import { ownersOf, findDashboardAgents, toTranscriptsItem } from './usage';

const PAGE_SIZE = 50;
const AGENT_FIELDS = 'id author coOwners coAdmins collaborators draftOf transcripts';

export interface TranscriptDeps
  extends Pick<
    AdminUsageDeps,
    'findAgents' | 'findAccessibleResources' | 'findUsers' | 'isAgentAdmin'
  > {
  setAgentTranscripts: (agentId: string, enabled: boolean) => Promise<IAgent | null>;
  listAgentConversations: (query: AgentConversationQuery) => Promise<AgentConversationRow[]>;
  getAgentConversation: (query: {
    agentId: string;
    conversationId: string;
    since: Date;
  }) => Promise<{ conversation: AgentConversationRow; messages: IMessage[] } | null>;
}

type ContentPart = { type?: string; text?: string | { value?: string }; error?: string };

const partText = (part: ContentPart | null | undefined): string => {
  if (part?.type === 'text') {
    return typeof part.text === 'string' ? part.text : (part.text?.value ?? '');
  }
  return part?.type === 'error' ? (part.error ?? '') : '';
};

/** What the student saw: text and error parts only. Reasoning and tool calls stay on the server. */
export function transcriptText(message: Pick<IMessage, 'text' | 'content'>): string {
  const parts = message.content as ContentPart[] | undefined;
  if (!Array.isArray(parts) || parts.length === 0) {
    return message.text ?? '';
  }
  return parts.map(partText).filter(Boolean).join('\n\n');
}

type Student = Pick<IUser, 'name' | 'email' | 'provider' | 'embedAgentId'>;

const sourceOf = (row: AgentConversationRow, student?: Student): AdminTranscriptSource => {
  if (row.apiKeyName) {
    return 'api';
  }
  return student?.provider === 'guest' && student.embedAgentId != null ? 'embed' : 'gieschat';
};

const toConversationItem = (
  row: AgentConversationRow,
  student?: Student,
): AdminTranscriptConversation => ({
  conversationId: row.conversationId,
  title: row.title,
  student: { userId: row.user, name: student?.name ?? '', email: student?.email ?? '' },
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
  messageCount: row.messageCount,
  source: sourceOf(row, student),
  apiKeyName: row.apiKeyName,
});

const toMessageItem = (message: IMessage): AdminTranscriptMessage => ({
  messageId: message.messageId,
  isCreatedByUser: message.isCreatedByUser === true,
  sender: message.sender ?? '',
  createdAt: new Date(message.createdAt ?? 0).toISOString(),
  text: transcriptText(message),
  error: message.error === true,
});

/**
 * Transcripts on the dashboard. Who may read is the dashboard's own scope (author, co-admins,
 * collaborators, editors, `manage:agents`); only the author, co-admins and admins flip the
 * switch. Drafts never have transcripts.
 */
export function createTranscriptHandlers(deps: TranscriptDeps): {
  updateTranscripts: (req: ServerRequest, res: Response) => Promise<Response>;
  listConversations: (req: ServerRequest, res: Response) => Promise<Response>;
  getTranscript: (req: ServerRequest, res: Response) => Promise<Response>;
} {
  async function findAgent(user: IUser, agentId: string) {
    const admin = await deps.isAgentAdmin(user);
    const [agent] = await findDashboardAgents(deps, user, agentId, AGENT_FIELDS, admin);
    return { agent: agent?.draftOf ? undefined : agent, admin };
  }

  async function findReadableAgent(req: ServerRequest): Promise<IAgent | undefined> {
    const agentId = (req.params as { agent_id?: unknown }).agent_id;
    if (req.user == null || typeof agentId !== 'string') {
      return undefined;
    }
    const { agent } = await findAgent(req.user, agentId);
    return agent?.transcripts?.enabled ? agent : undefined;
  }

  async function resolveStudents(ids: string[]): Promise<Map<string, Student>> {
    const users = await deps.findUsers(
      { _id: { $in: [...new Set(ids)] } },
      'name email provider embedAgentId',
    );
    return new Map(users.map((user) => [String(user._id), user]));
  }

  async function updateTranscripts(req: ServerRequest, res: Response): Promise<Response> {
    const agentId = (req.params as { agent_id?: unknown }).agent_id;
    const enabled = (req.body as { enabled?: unknown } | undefined)?.enabled;
    if (typeof agentId !== 'string' || typeof enabled !== 'boolean') {
      return res.status(400).json({ error: 'agent_id and a boolean enabled are required' });
    }
    if (req.user == null) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    try {
      const callerId = String(req.user._id);
      const { agent, admin } = await findAgent(req.user, agentId);
      if (!agent) {
        return res.status(404).json({ error: 'Agent not found' });
      }
      const canFlip =
        admin || ownersOf(agent).includes(callerId) || (agent.coAdmins ?? []).includes(callerId);
      if (!canFlip) {
        return res.status(403).json({ error: 'Only an owner or a co-admin can change this' });
      }
      const updated = await deps.setAgentTranscripts(agent.id, enabled);
      return res.status(200).json({ transcripts: toTranscriptsItem(updated?.transcripts) });
    } catch (error) {
      logger.error('[adminTranscripts] updateTranscripts error:', error);
      return res.status(500).json({ error: 'Failed to update transcripts' });
    }
  }

  async function listConversations(req: ServerRequest, res: Response): Promise<Response> {
    const { userId, cursor } = req.query as { userId?: unknown; cursor?: unknown };
    const before = typeof cursor === 'string' ? new Date(cursor) : undefined;
    if (
      (userId !== undefined && typeof userId !== 'string') ||
      (cursor !== undefined && (before === undefined || Number.isNaN(before.getTime())))
    ) {
      return res.status(400).json({ error: 'Invalid userId or cursor' });
    }
    try {
      const agent = await findReadableAgent(req);
      if (!agent?.transcripts) {
        return res.status(404).json({ error: 'Transcripts are not available' });
      }
      const rows = await deps.listAgentConversations({
        agentId: agent.id,
        since: agent.transcripts.since,
        userId,
        before,
        limit: PAGE_SIZE,
      });
      const students = rows.length > 0 ? await resolveStudents(rows.map((row) => row.user)) : null;
      const conversations = rows.map((row) => toConversationItem(row, students?.get(row.user)));
      const nextCursor =
        rows.length === PAGE_SIZE ? rows[rows.length - 1].updatedAt.toISOString() : null;
      return res.status(200).json({ conversations, nextCursor });
    } catch (error) {
      logger.error('[adminTranscripts] listConversations error:', error);
      return res.status(500).json({ error: 'Failed to list conversations' });
    }
  }

  async function getTranscript(req: ServerRequest, res: Response): Promise<Response> {
    const conversationId = (req.params as { conversationId?: unknown }).conversationId;
    if (typeof conversationId !== 'string') {
      return res.status(400).json({ error: 'conversationId is required' });
    }
    try {
      const agent = await findReadableAgent(req);
      const found = agent?.transcripts
        ? await deps.getAgentConversation({
            agentId: agent.id,
            conversationId,
            since: agent.transcripts.since,
          })
        : null;
      if (!found) {
        return res.status(404).json({ error: 'Conversation not found' });
      }
      const students = await resolveStudents([found.conversation.user]);
      const messages = found.messages.map(toMessageItem).filter((message) => message.text !== '');
      return res.status(200).json({
        conversation: {
          ...toConversationItem(found.conversation, students.get(found.conversation.user)),
          messageCount: messages.length,
        },
        messages,
      });
    } catch (error) {
      logger.error('[adminTranscripts] getTranscript error:', error);
      return res.status(500).json({ error: 'Failed to read the conversation' });
    }
  }

  return { updateTranscripts, listConversations, getTranscript };
}
