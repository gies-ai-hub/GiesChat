import { Types } from 'mongoose';
import type { Response } from 'express';
import type { IAgent, IMessage, IUser } from '@librechat/data-schemas';
import type { ServerRequest } from '~/types/http';
import type { TranscriptDeps } from './transcripts';
import { createTranscriptHandlers, transcriptText } from './transcripts';

jest.mock('@librechat/data-schemas', () => ({
  ...jest.requireActual('@librechat/data-schemas'),
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const author = new Types.ObjectId().toString();
const coAdmin = new Types.ObjectId().toString();
const collaborator = new Types.ObjectId().toString();
const outsider = new Types.ObjectId().toString();
const student = new Types.ObjectId().toString();
const guest = new Types.ObjectId().toString();
const guestLogin = new Types.ObjectId().toString();
const switchedOn = new Date('2027-01-10T09:00:00.000Z');

const user = (id: string) => ({ _id: id, role: 'USER' }) as unknown as IUser;

const agent = (overrides: Partial<IAgent> = {}): IAgent =>
  ({
    id: 'agent_t',
    author,
    coAdmins: [coAdmin],
    collaborators: [collaborator],
    transcripts: { enabled: true, since: switchedOn },
    ...overrides,
  }) as IAgent;

type Filter = { id?: string; $or?: Record<string, string>[] };

const inScope = (candidate: IAgent, filter: Filter): boolean =>
  (filter.id === undefined || candidate.id === filter.id) &&
  (filter.$or === undefined ||
    filter.$or.some(
      (condition) =>
        String(candidate.author) === condition.author ||
        (candidate.coAdmins ?? []).includes(condition.coAdmins) ||
        (candidate.collaborators ?? []).includes(condition.collaborators),
    ));

const row = (conversationId: string, userId: string, updatedAt: string, apiKeyName?: string) => ({
  conversationId,
  title: null,
  user: userId,
  createdAt: new Date(updatedAt),
  updatedAt: new Date(updatedAt),
  apiKeyName: apiKeyName ?? null,
  messageCount: 4,
});

function createDeps(agents: IAgent[], admin = false) {
  const deps = {
    findAgents: jest.fn(async (filter: Filter) => agents.filter((a) => inScope(a, filter))),
    findAccessibleResources: jest.fn(async () => []),
    isAgentAdmin: jest.fn(async () => admin),
    findUsers: jest.fn(async () => [
      { _id: new Types.ObjectId(student), name: 'Sample Student', email: 's@example.edu' },
      {
        _id: new Types.ObjectId(guest),
        name: 'Guest',
        email: '',
        provider: 'guest',
        embedAgentId: 'agent_t',
      },
      { _id: new Types.ObjectId(guestLogin), name: 'Guest login', email: '', provider: 'guest' },
    ]),
    setAgentTranscripts: jest.fn(async (_id: string, enabled: boolean) =>
      agent({ transcripts: enabled ? { enabled: true, since: switchedOn } : undefined }),
    ),
    listAgentConversations: jest.fn(async () => [
      row('c1', student, '2027-01-12T10:00:00.000Z'),
      row('c2', guest, '2027-01-11T10:00:00.000Z'),
      row('c3', student, '2027-01-10T10:00:00.000Z', 'Course site'),
      row('c4', guestLogin, '2027-01-10T09:30:00.000Z'),
    ]),
    getAgentConversation: jest.fn(async () => ({
      conversation: row('c1', student, '2027-01-12T10:00:00.000Z'),
      messages: [
        {
          messageId: 'm1',
          isCreatedByUser: true,
          sender: 'User',
          text: 'Start the session',
          createdAt: new Date('2027-01-12T09:58:00.000Z'),
        },
        {
          messageId: 'm2',
          isCreatedByUser: false,
          sender: 'Tess',
          content: [
            { type: 'think', think: 'hidden plan' },
            { type: 'text', text: 'Thanks for coming in.' },
          ],
          createdAt: new Date('2027-01-12T09:59:00.000Z'),
        },
        {
          messageId: 'm3',
          isCreatedByUser: false,
          sender: 'Tess',
          content: [{ type: 'tool_call', tool_call: { name: 'file_search' } }],
          createdAt: new Date('2027-01-12T09:59:30.000Z'),
        },
        {
          messageId: 'm4',
          isCreatedByUser: false,
          sender: 'Tess',
          error: true,
          content: [{ type: 'error', error: 'Something went wrong.' }],
          createdAt: new Date('2027-01-12T10:00:00.000Z'),
        },
      ] as unknown as IMessage[],
    })),
  };
  return deps as typeof deps & TranscriptDeps;
}

function call(
  handler: (req: ServerRequest, res: Response) => Promise<Response>,
  callerId: string,
  { params = {}, query = {}, body = {} }: { params?: object; query?: object; body?: object } = {},
) {
  const res = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  const req = { params: { agent_id: 'agent_t', ...params }, query, body, user: user(callerId) };
  return handler(req as unknown as ServerRequest, res as unknown as Response).then(() => ({
    status: res.status.mock.calls[0]?.[0],
    body: res.json.mock.calls[0]?.[0],
  }));
}

describe('transcriptText', () => {
  it('keeps text and error parts and drops reasoning and tool calls', () => {
    const content = [
      { type: 'think', think: 'secret' },
      { type: 'text', text: 'Hello' },
      { type: 'tool_call', tool_call: { name: 'file_search' } },
      { type: 'text', text: { value: 'Again' } },
      { type: 'error', error: 'Failed' },
    ];
    expect(transcriptText({ content } as IMessage)).toBe('Hello\n\nAgain\n\nFailed');
  });

  it('falls back to text, and is empty for a reply with nothing visible', () => {
    expect(transcriptText({ text: 'Hi there' } as IMessage)).toBe('Hi there');
    expect(transcriptText({ text: '', content: [{ type: 'think', think: 'x' }] } as IMessage)).toBe(
      '',
    );
  });
});

describe('transcript switch', () => {
  it.each([author, coAdmin])('lets the author and co-admins turn it on', async (caller) => {
    const deps = createDeps([agent({ transcripts: undefined })]);
    const result = await call(createTranscriptHandlers(deps).updateTranscripts, caller, {
      body: { enabled: true },
    });
    expect(deps.setAgentTranscripts).toHaveBeenCalledWith('agent_t', true);
    expect(result).toEqual({
      status: 200,
      body: { transcripts: { enabled: true, since: switchedOn.toISOString() } },
    });
  });

  it('lets a GiesChat admin turn it off on any agent', async () => {
    const deps = createDeps([agent()], true);
    const result = await call(createTranscriptHandlers(deps).updateTranscripts, outsider, {
      body: { enabled: false },
    });
    expect(deps.setAgentTranscripts).toHaveBeenCalledWith('agent_t', false);
    expect(result).toEqual({ status: 200, body: { transcripts: null } });
  });

  it('refuses a collaborator, who may read but not flip it', async () => {
    const deps = createDeps([agent()]);
    const result = await call(createTranscriptHandlers(deps).updateTranscripts, collaborator, {
      body: { enabled: false },
    });
    expect(result.status).toBe(403);
    expect(deps.setAgentTranscripts).not.toHaveBeenCalled();
  });

  it('rejects a body without a boolean', async () => {
    const deps = createDeps([agent()]);
    const result = await call(createTranscriptHandlers(deps).updateTranscripts, author, {
      body: { enabled: 'yes' },
    });
    expect(result.status).toBe(400);
  });
});

describe('who reaches transcripts', () => {
  const handlers = (deps: TranscriptDeps) => createTranscriptHandlers(deps);
  const routes = [
    ['updateTranscripts', { body: { enabled: true } }],
    ['listConversations', {}],
    ['getTranscript', { params: { conversationId: 'c1' } }],
  ] as const;

  it.each(routes)('%s answers 404 to someone outside the agent', async (name, input) => {
    const deps = createDeps([agent()]);
    expect((await call(handlers(deps)[name], outsider, input)).status).toBe(404);
  });

  it.each(routes)('%s answers 404 on a draft, even to its author', async (name, input) => {
    const deps = createDeps([agent({ draftOf: 'agent_prod' })]);
    expect((await call(handlers(deps)[name], author, input)).status).toBe(404);
  });

  it.each(routes.slice(1))('%s answers 404 while the switch is off', async (name, input) => {
    const deps = createDeps([agent({ transcripts: undefined })]);
    expect((await call(handlers(deps)[name], collaborator, input)).status).toBe(404);
    expect(deps.listAgentConversations).not.toHaveBeenCalled();
    expect(deps.getAgentConversation).not.toHaveBeenCalled();
  });
});

describe('conversation list', () => {
  it('lists conversations since the switch, with names and sources', async () => {
    const deps = createDeps([agent()]);
    const result = await call(createTranscriptHandlers(deps).listConversations, collaborator, {
      query: { userId: student, cursor: '2027-01-13T00:00:00.000Z' },
    });
    expect(deps.listAgentConversations).toHaveBeenCalledWith({
      agentId: 'agent_t',
      since: switchedOn,
      userId: student,
      before: new Date('2027-01-13T00:00:00.000Z'),
      limit: 50,
    });
    expect(result.status).toBe(200);
    expect(result.body.nextCursor).toBeNull();
    expect(
      result.body.conversations.map(
        (c: { conversationId: string; student: { name: string }; source: string }) => [
          c.conversationId,
          c.student.name,
          c.source,
        ],
      ),
    ).toEqual([
      ['c1', 'Sample Student', 'gieschat'],
      ['c2', 'Guest', 'embed'],
      ['c3', 'Sample Student', 'api'],
      ['c4', 'Guest login', 'gieschat'],
    ]);
  });

  it('hands back a cursor when a full page came back', async () => {
    const deps = createDeps([agent()]);
    const page = Array.from({ length: 50 }, (_, i) =>
      row(`c${i}`, student, new Date(Date.UTC(2027, 0, 20) - i * 60000).toISOString()),
    );
    deps.listAgentConversations.mockResolvedValueOnce(page);
    const result = await call(createTranscriptHandlers(deps).listConversations, author);
    expect(result.body.nextCursor).toBe(page[49].updatedAt.toISOString());
  });

  it('rejects a cursor that is not a date', async () => {
    const deps = createDeps([agent()]);
    const result = await call(createTranscriptHandlers(deps).listConversations, author, {
      query: { cursor: 'soon' },
    });
    expect(result.status).toBe(400);
  });
});

describe('one transcript', () => {
  it('returns what the student saw, nothing hidden', async () => {
    const deps = createDeps([agent()]);
    const result = await call(createTranscriptHandlers(deps).getTranscript, coAdmin, {
      params: { conversationId: 'c1' },
    });
    expect(deps.getAgentConversation).toHaveBeenCalledWith({
      agentId: 'agent_t',
      conversationId: 'c1',
      since: switchedOn,
    });
    expect(result.status).toBe(200);
    expect(result.body.conversation.student.name).toBe('Sample Student');
    expect(result.body.messages).toEqual([
      {
        messageId: 'm1',
        isCreatedByUser: true,
        sender: 'User',
        text: 'Start the session',
        createdAt: '2027-01-12T09:58:00.000Z',
        error: false,
      },
      {
        messageId: 'm2',
        isCreatedByUser: false,
        sender: 'Tess',
        text: 'Thanks for coming in.',
        createdAt: '2027-01-12T09:59:00.000Z',
        error: false,
      },
      {
        messageId: 'm4',
        isCreatedByUser: false,
        sender: 'Tess',
        text: 'Something went wrong.',
        createdAt: '2027-01-12T10:00:00.000Z',
        error: true,
      },
    ]);
    expect(JSON.stringify(result.body)).not.toContain('hidden plan');
  });

  it('answers 404 for a conversation the agent cannot read', async () => {
    const deps = createDeps([agent()]);
    deps.getAgentConversation.mockResolvedValueOnce(null);
    const result = await call(createTranscriptHandlers(deps).getTranscript, author, {
      params: { conversationId: 'c-old' },
    });
    expect(result.status).toBe(404);
  });
});
