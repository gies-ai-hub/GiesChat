import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { COURSE_AGENT_PROVIDER, REVIEW_RIVAL_MODEL } from 'librechat-data-provider';
import { createModels, createMethods } from '@librechat/data-schemas';
import type { IUser, IMessage } from '@librechat/data-schemas';
import type { AdminReviewCard, AdminReviewQueue } from 'librechat-data-provider';
import type { Response } from 'express';
import type { ServerRequest } from '~/types/http';
import type { ReviewDeps } from './testing';
import { createReviewHandlers, turnsFor, searchesOf } from './testing';

jest.mock('@librechat/data-schemas', () => ({
  ...jest.requireActual('@librechat/data-schemas'),
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

let mongoServer: MongoMemoryServer;
let db: ReturnType<typeof createMethods>;
let tester: IUser;
let student: IUser;

type Captured = { status: number; body: unknown };

function call(
  handler: (req: ServerRequest, res: Response) => Promise<unknown>,
  req: object,
): Promise<Captured> {
  const captured: Captured = { status: 200, body: undefined };
  const res = {
    status(code: number) {
      captured.status = code;
      return this;
    },
    json(body: unknown) {
      captured.body = body;
      return this;
    },
    end() {
      return this;
    },
  } as unknown as Response;
  return handler(req as ServerRequest, res).then(() => captured);
}

const SEARCH = {
  type: 'tool_call',
  tool_call: {
    name: 'file_search',
    args: '{"query":"Case 2 due date"}',
    output: 'File: Assignments.html\nRelevance: 0.8100\nContent: Case 2 due Oct 16',
  },
};
const text = (value: string) => ({ type: 'text', text: value });

const askTestModel = jest.fn(async () => ({
  model: REVIEW_RIVAL_MODEL,
  text: 'Sol: Oct 16',
  ms: 5,
}));
let handlers: ReturnType<typeof createReviewHandlers>;
let baseDeps: ReviewDeps;

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  createModels(mongoose);
  await mongoose.models.ReplyReview.syncIndexes();
  db = createMethods(mongoose);
  tester = (await db.createUser(
    { email: 'tester@illinois.edu', name: 'Ada Tester' },
    undefined,
    true,
    true,
  )) as IUser;
  student = (await db.createUser(
    { email: 'student@illinois.edu', name: 'Sam' },
    undefined,
    true,
    true,
  )) as IUser;
  const owner = String(tester._id);
  await mongoose.models.Agent.collection.insertMany([
    {
      id: 'agent_gies',
      name: 'FIN 300 Course Assistant',
      provider: COURSE_AGENT_PROVIDER,
      model: 'tinker://run/gies-chat-02',
      instructions: 'Answer about FIN 300. Today is {{current_date}}.',
      author: tester._id,
    },
    {
      id: 'agent_luna',
      name: 'Luna helper',
      provider: 'Azure OpenAI',
      model: 'gpt-6-luna',
      author: tester._id,
    },
  ]);
  await mongoose.models.Conversation.collection.insertMany([
    { conversationId: 'c1', user: owner, agent_id: 'agent_gies', endpoint: 'agents' },
    { conversationId: 'c2', user: owner, agent_id: 'agent_luna', endpoint: 'agents' },
  ]);
  const at = (m: number) => new Date(Date.UTC(2026, 11, 18, 20, m));
  await mongoose.models.Message.collection.insertMany([
    {
      messageId: 'u1',
      parentMessageId: '00000000-0000-0000-0000-000000000000',
      conversationId: 'c1',
      user: owner,
      isCreatedByUser: true,
      text: 'When is Case 2 due?',
      createdAt: at(1),
    },
    {
      messageId: 'a1',
      parentMessageId: 'u1',
      conversationId: 'c1',
      user: owner,
      isCreatedByUser: false,
      content: [SEARCH, text('Case 2 is due Oct 16.')],
      createdAt: at(2),
    },
    {
      messageId: 'u2',
      parentMessageId: 'a1',
      conversationId: 'c1',
      user: owner,
      isCreatedByUser: true,
      text: 'Groups?',
      createdAt: at(3),
    },
    {
      messageId: 'a2',
      parentMessageId: 'u2',
      conversationId: 'c1',
      user: owner,
      isCreatedByUser: false,
      content: [text('Up to three.')],
      createdAt: at(4),
    },
    {
      messageId: 'l1',
      parentMessageId: 'x',
      conversationId: 'c2',
      user: owner,
      isCreatedByUser: false,
      text: 'Luna',
      createdAt: at(5),
    },
  ]);
  baseDeps = {
    canReview: async (user) => String(user._id) === String(tester._id),
    listTesterIds: async () => [String(tester._id)],
    sharedAgentIds: [],
    grantAgentAccess: jest.fn(async () => undefined),
    findFirstReplyReview: db.findFirstReplyReview,
    findAgents: db.getAgents,
    findAccessibleResources: async () => [],
    getAgent: db.getAgent,
    getFiles: db.getFiles,
    searchDocuments: async () => '',
    getConvo: db.getConvo,
    getMessages: (filter, select) => db.getMessages(filter, select) as Promise<IMessage[]>,
    findAgentReplies: db.findAgentReplies,
    findReplyReviews: db.findReplyReviews,
    getReplyReview: db.getReplyReview,
    createReplyReview: db.createReplyReview,
    setReplyVerdict: db.setReplyVerdict,
    clearReplyVerdict: db.clearReplyVerdict,
    resolveModelTestEndpoint: async () => ({
      provider: 'Azure OpenAI',
      baseURL: 'http://azure',
      apiKey: 'k',
      models: [REVIEW_RIVAL_MODEL],
    }),
    askTestModel,
    pickGiesSide: () => 'B',
  };
  handlers = createReviewHandlers(baseDeps);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('searchesOf / turnsFor', () => {
  it('reads file_search queries and outputs', () => {
    expect(searchesOf({ content: [SEARCH, text('x')] } as IMessage)).toEqual([
      { query: 'Case 2 due date', output: SEARCH.tool_call.output },
    ]);
  });

  it('walks parents back from the reply, oldest first', () => {
    const turns = turnsFor(
      [
        { messageId: 'u1', isCreatedByUser: true, text: 'Q1' },
        { messageId: 'a1', parentMessageId: 'u1', isCreatedByUser: false, text: 'A1' },
        { messageId: 'u2', parentMessageId: 'a1', isCreatedByUser: true, text: 'Q2' },
        { messageId: 'a2', parentMessageId: 'u2', isCreatedByUser: false, text: 'A2' },
      ] as IMessage[],
      'a2',
    );
    expect(turns?.map((t) => [t.question, t.reply])).toEqual([
      ['Q1', 'A1'],
      ['Q2', 'A2'],
    ]);
    expect(turnsFor([{ messageId: 'a', isCreatedByUser: false }] as IMessage[], 'a')).toBeNull();
  });
});

describe('review handlers', () => {
  it('refuses anyone without test:features', async () => {
    const res = await call(handlers.getQueue, { user: student });
    expect(res.status).toBe(403);
  });

  it("queues only the tester's Gies replies", async () => {
    const res = await call(handlers.getQueue, { user: tester });
    const body = res.body as AdminReviewQueue;
    expect(body.items.map((item) => item.messageId)).toEqual(['a2', 'a1']);
    expect(body).toMatchObject({ total: 2, reviewed: 0 });
    expect(body.items[0].agentName).toBe('FIN 300 Course Assistant');
  });

  it('builds a blind card once, with the earlier turn as history', async () => {
    const res = await call(handlers.getCard, { user: tester, params: { messageId: 'a2' } });
    expect(res.status).toBe(200);
    const card = res.body as AdminReviewCard;
    expect(card.question).toBe('Groups?');
    expect(card.answers).toEqual({ A: 'Sol: Oct 16', B: 'Up to three.' });
    const [params] = askTestModel.mock.calls[0] as unknown as [
      { system: string; history: unknown[]; question: string },
    ];
    expect(params.history).toEqual([
      { role: 'user', content: 'When is Case 2 due?' },
      { role: 'assistant', content: 'Case 2 is due Oct 16.' },
    ]);
    expect(params.system).toContain('Today is 2026-12-18');
    await call(handlers.getCard, { user: tester, params: { messageId: 'a2' } });
    expect(askTestModel).toHaveBeenCalledTimes(1);
  });

  it('saves the pick in model terms, and undo puts it back in the queue', async () => {
    const bad = await call(handlers.saveReview, {
      user: tester,
      params: { messageId: 'a2' },
      body: { pick: 'A', reasons: ['both_wrong'] },
    });
    expect(bad.status).toBe(400);
    const saved = await call(handlers.saveReview, {
      user: tester,
      params: { messageId: 'a2' },
      body: {
        pick: 'A',
        reasons: ['other_wrong'],
        why: '  Gies said three, the syllabus says two ',
      },
    });
    expect(saved.body).toEqual({ giesSide: 'B', rivalModel: REVIEW_RIVAL_MODEL });
    expect(await db.getReplyReview(String(tester._id), 'a2')).toMatchObject({
      verdict: 'rival',
      reasons: ['other_wrong'],
      why: 'Gies said three, the syllabus says two',
    });
    const queue = (await call(handlers.getQueue, { user: tester })).body as AdminReviewQueue;
    expect(queue).toMatchObject({ total: 2, reviewed: 1 });
    expect(queue.items.map((item) => item.messageId)).toEqual(['a1']);

    expect(
      (await call(handlers.undoReview, { user: tester, params: { messageId: 'a2' } })).status,
    ).toBe(204);
    const after = (await call(handlers.getQueue, { user: tester })).body as AdminReviewQueue;
    expect(after.reviewed).toBe(0);
  });

  it("won't compare a reply that isn't Gies or isn't the tester's", async () => {
    const luna = await call(handlers.getCard, { user: tester, params: { messageId: 'l1' } });
    expect(luna.status).toBe(404);
    const save = await call(handlers.saveReview, {
      user: tester,
      params: { messageId: 'a1' },
      body: { pick: 'same', reasons: ['both_right'] },
    });
    expect(save.status).toBe(404);
  });
});

describe('the sample-course set', () => {
  let second: IUser;
  let shared: ReturnType<typeof createReviewHandlers>;
  const grantAgentAccess = jest.fn(async () => undefined);

  beforeAll(async () => {
    second = (await db.createUser(
      { email: 'second@illinois.edu', name: 'Bo Tester' },
      undefined,
      true,
      true,
    )) as IUser;
    const testers = [String(tester._id), String(second._id)];
    await mongoose.models.Agent.collection.insertOne({
      id: 'agent_sample',
      name: 'FIN 199 Course Assistant (sample)',
      provider: COURSE_AGENT_PROVIDER,
      model: 'tinker://run/gies-chat-02',
      instructions: 'Answer about FIN 199.',
      author: tester._id,
    });
    const chat = (conversationId: string, user: IUser, question: string, answer: string) => [
      {
        messageId: `u-${conversationId}`,
        parentMessageId: '00000000-0000-0000-0000-000000000000',
        conversationId,
        user: String(user._id),
        isCreatedByUser: true,
        text: question,
        createdAt: new Date(Date.UTC(2026, 11, 19, 4)),
      },
      {
        messageId: `a-${conversationId}`,
        parentMessageId: `u-${conversationId}`,
        conversationId,
        user: String(user._id),
        isCreatedByUser: false,
        content: [text(answer)],
        createdAt: new Date(Date.UTC(2026, 11, 19, 4, 1)),
      },
    ];
    await mongoose.models.Conversation.collection.insertMany([
      { conversationId: 's1', user: String(tester._id), agent_id: 'agent_sample' },
      { conversationId: 's2', user: String(student._id), agent_id: 'agent_sample' },
    ]);
    await mongoose.models.Message.collection.insertMany([
      ...chat('s1', tester, 'When is the midterm?', 'Thursday, March 4.'),
      ...chat('s2', student, 'Is the final curved?', 'No.'),
    ]);
    shared = createReviewHandlers({
      ...baseDeps,
      canReview: async (user) => testers.includes(String(user._id)),
      listTesterIds: async () => testers,
      sharedAgentIds: ['agent_sample'],
      grantAgentAccess,
    });
  });

  it("queues other testers' sample replies, never students', and opens the agent to chat", async () => {
    const body = (await call(shared.getQueue, { user: second })).body as AdminReviewQueue;
    expect(body.items.map((item) => [item.messageId, item.shared])).toEqual([['a-s1', true]]);
    expect(body).toMatchObject({ total: 1, reviewed: 0 });
    expect(body.agents[0]).toEqual({
      id: 'agent_sample',
      name: 'FIN 199 Course Assistant (sample)',
    });
    expect(grantAgentAccess).toHaveBeenCalledWith(
      expect.objectContaining({ userId: String(second._id), role: 'viewer' }),
    );
  });

  it('gives every tester the same Sol answer, asking Sol once', async () => {
    askTestModel.mockClear();
    const mine = await call(shared.getCard, { user: tester, params: { messageId: 'a-s1' } });
    const theirs = await call(shared.getCard, { user: second, params: { messageId: 'a-s1' } });
    expect(askTestModel).toHaveBeenCalledTimes(1);
    expect((theirs.body as AdminReviewCard).answers).toEqual(
      (mine.body as AdminReviewCard).answers,
    );
    const saved = await call(shared.saveReview, {
      user: second,
      params: { messageId: 'a-s1' },
      body: { pick: 'B', reasons: ['more_accurate'] },
    });
    expect(saved.status).toBe(200);
    expect((await db.getReplyReview(String(tester._id), 'a-s1'))?.verdict).toBeNull();
  });

  it("won't open another tester's reply outside the sample set, or a student's in it", async () => {
    for (const messageId of ['a1', 'a-s2']) {
      const res = await call(shared.getCard, { user: second, params: { messageId } });
      expect(res.status).toBe(404);
    }
  });
});
