import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createReplyReviewMethods } from './replyReview';
import type { ReplyReviewInput } from './replyReview';
import { createModels } from '../models';

let mongoServer: InstanceType<typeof MongoMemoryServer>;
let methods: ReturnType<typeof createReplyReviewMethods>;

const tester = new mongoose.Types.ObjectId();
const other = new mongoose.Types.ObjectId();
const at = (minute: number) => new Date(Date.UTC(2026, 11, 18, 14, minute));

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  createModels(mongoose);
  await mongoose.models.ReplyReview.syncIndexes();
  methods = createReplyReviewMethods(mongoose);
  await mongoose.models.Conversation.collection.insertMany([
    { conversationId: 'c-gies', agent_id: 'agent_gies', user: String(tester) },
    { conversationId: 'c-luna', agent_id: 'agent_luna', user: String(tester) },
    { conversationId: 'c-theirs', agent_id: 'agent_gies', user: String(other) },
  ]);
  const message = (messageId: string, conversationId: string, user: unknown, extra = {}) => ({
    messageId,
    conversationId,
    user: String(user),
    isCreatedByUser: false,
    createdAt: at(Number(messageId.replace(/\D/g, '')) || 0),
    ...extra,
  });
  await mongoose.models.Message.collection.insertMany([
    message('m1', 'c-gies', tester),
    message('m2', 'c-gies', tester),
    message('m3', 'c-gies', tester, { isCreatedByUser: true }),
    message('m4', 'c-gies', tester, { unfinished: true }),
    message('m5', 'c-gies', tester, { error: true }),
    message('m6', 'c-luna', tester),
    message('m7', 'c-theirs', other),
  ]);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

const input = (messageId: string, rivalReply = 'Sol says') =>
  ({
    user: String(tester),
    messageId,
    conversationId: 'c-gies',
    agentId: 'agent_gies',
    giesModel: 'tinker://run/sampler_weights/gies-chat-02',
    rivalModel: 'gpt-6.2-sol',
    rivalReply,
    giesSide: 'B',
    turns: [{ question: 'When is Case 2 due?', reply: 'Oct 16', searches: [], askedAt: at(1) }],
    instructions: 'You answer questions about FIN 300.',
    documents: ['Syllabus (FIN 300).html'],
  }) as ReplyReviewInput;

describe('findAgentReplies', () => {
  it("lists only finished AI replies in the user's own conversations with those agents", async () => {
    const rows = await methods.findAgentReplies({
      users: [String(tester)],
      agentIds: ['agent_gies'],
      limit: 10,
    });
    expect(rows.map((row) => row.messageId)).toEqual(['m2', 'm1']);
    expect(rows[0]).toMatchObject({
      user: String(tester),
      conversationId: 'c-gies',
      agentId: 'agent_gies',
    });
  });

  it("includes other users' replies only when they are listed", async () => {
    const rows = await methods.findAgentReplies({
      users: [String(tester), String(other)],
      agentIds: ['agent_gies'],
      limit: 10,
    });
    expect(rows.map((row) => [row.messageId, row.user])).toEqual([
      ['m7', String(other)],
      ['m2', String(tester)],
      ['m1', String(tester)],
    ]);
  });

  it('returns nothing for no agents', async () => {
    const rows = await methods.findAgentReplies({
      users: [String(tester)],
      agentIds: [],
      limit: 10,
    });
    expect(rows).toEqual([]);
  });
});

describe('reviews', () => {
  it('creates once, saves a verdict, and undo clears it', async () => {
    const first = await methods.createReplyReview(input('m1'));
    const again = await methods.createReplyReview(input('m1', 'a second Sol answer'));
    expect(String(again._id)).toBe(String(first._id));
    expect(again.rivalReply).toBe('Sol says');
    expect(again.verdict).toBeNull();

    const saved = await methods.setReplyVerdict(String(tester), 'm1', {
      verdict: 'rival',
      reasons: ['other_wrong'],
      why: 'Gies gave the wrong date',
    });
    expect(saved).toMatchObject({ verdict: 'rival', reasons: ['other_wrong'] });
    expect(saved?.reviewedAt).toBeInstanceOf(Date);
    expect(await methods.findReplyReviews(String(tester))).toEqual([
      expect.objectContaining({ messageId: 'm1', verdict: 'rival' }),
    ]);

    const undone = await methods.clearReplyVerdict(String(tester), 'm1');
    expect(undone).toMatchObject({ verdict: null, reasons: [], reviewedAt: null });
    expect(undone?.why).toBeUndefined();
  });

  it("finds the first tester's review of a reply for the next tester", async () => {
    expect(await methods.findFirstReplyReview('m2')).toBeNull();
    await methods.createReplyReview(input('m2', 'first Sol answer'));
    await methods.createReplyReview({ ...input('m2', 'later Sol answer'), user: String(other) });
    expect((await methods.findFirstReplyReview('m2'))?.rivalReply).toBe('first Sol answer');
  });

  it("never touches another tester's review", async () => {
    expect(
      await methods.setReplyVerdict(String(other), 'm1', { verdict: 'gies', reasons: [] }),
    ).toBeNull();
    expect(await methods.getReplyReview(String(other), 'm1')).toBeNull();
  });
});
