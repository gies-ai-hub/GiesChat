import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createAppKeyUsageMethods } from './appKeyUsage';
import { createModels } from '../models';

let mongoServer: InstanceType<typeof MongoMemoryServer>;
let methods: ReturnType<typeof createAppKeyUsageMethods>;

const since = new Date('2026-12-01T00:00:00Z');
const before = new Date('2026-11-20T00:00:00Z');
const inside = new Date('2026-12-05T00:00:00Z');
const userA = new mongoose.Types.ObjectId();
const userB = new mongoose.Types.ObjectId();

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  createModels(mongoose);
  methods = createAppKeyUsageMethods(mongoose);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

async function convo(conversationId: string, apiKeyId: string, agentId: string, user: unknown) {
  await mongoose.models.Conversation.collection.insertOne({
    conversationId,
    apiKeyId,
    agent_id: agentId,
    user: String(user),
    endpoint: 'agents',
    createdAt: inside,
    updatedAt: inside,
  });
}

async function tx(
  conversationId: string,
  tokenType: string,
  rawAmount: number,
  createdAt = inside,
) {
  await mongoose.models.Transaction.collection.insertOne({
    conversationId,
    tokenType,
    rawAmount,
    user: userA,
    createdAt,
    updatedAt: createdAt,
  });
}

describe('aggregateAppKeyUsage', () => {
  it('sums prompt and completion per key and agent inside the window', async () => {
    await convo('c1', 'keyA', 'agent_x', userA);
    await convo('c2', 'keyA', 'agent_y', userB);
    await convo('c3', 'keyA', 'agent_x', userB);
    await convo('c4', 'keyB', 'agent_z', userA);
    await convo('c5', 'keyC', 'agent_q', userA);
    await tx('c1', 'prompt', -1000);
    await tx('c1', 'completion', -200);
    await tx('c1', 'prompt', -5000, before);
    await tx('c2', 'prompt', -300);
    await tx('c2', 'completion', -30);
    await tx('c3', 'prompt', -10);
    await tx('c4', 'completion', -7);
    await tx('c5', 'prompt', -999);

    const { byAgent, byKey } = await methods.aggregateAppKeyUsage({
      keyIds: ['keyA', 'keyB'],
      since,
    });

    const agent = (key: string, id: string) =>
      byAgent.find((row) => row.apiKeyId === key && row.agentId === id);
    expect(agent('keyA', 'agent_x')).toMatchObject({
      tokensIn: 1010,
      tokensOut: 200,
      conversations: 2,
      users: 2,
    });
    expect(agent('keyA', 'agent_y')).toMatchObject({
      tokensIn: 300,
      tokensOut: 30,
      conversations: 1,
      users: 1,
    });
    expect(byKey.find((row) => row.apiKeyId === 'keyA')).toMatchObject({
      tokensIn: 1310,
      tokensOut: 230,
      conversations: 3,
      users: 2,
    });
    expect(byKey.find((row) => row.apiKeyId === 'keyB')).toMatchObject({
      tokensIn: 0,
      tokensOut: 7,
      conversations: 1,
      users: 1,
    });
    expect(byAgent.some((row) => row.apiKeyId === 'keyC')).toBe(false);
    expect(await methods.aggregateAppKeyUsage({ keyIds: [], since })).toEqual({
      byAgent: [],
      byKey: [],
    });
  });
});
