import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createAgentApiKeyMethods } from './agentApiKey';
import { createModels } from '../models';

let mongoServer: InstanceType<typeof MongoMemoryServer>;
let methods: ReturnType<typeof createAgentApiKeyMethods>;
const professor = new mongoose.Types.ObjectId();

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  createModels(mongoose);
  methods = createAgentApiKeyMethods(mongoose);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await mongoose.models.AgentApiKey.deleteMany({});
});

describe('per-agent API keys', () => {
  it('validates to the agent scope and counts each use', async () => {
    const created = await methods.createAgentApiKey({
      userId: professor,
      name: 'BADM 350 site',
      agentId: 'agent_a',
      audience: '11111111-2222-3333-4444-555555555555',
    });
    const validation = await methods.validateAgentApiKey(created.key);
    expect(validation).toMatchObject({
      name: 'BADM 350 site',
      agentId: 'agent_a',
      audience: '11111111-2222-3333-4444-555555555555',
    });
    await methods.validateAgentApiKey(created.key);
    const [listed] = await methods.listAgentApiKeysForAgents(['agent_a']);
    expect(listed.requestCount).toBe(2);
    expect(listed.lastUsedAt).toBeInstanceOf(Date);
  });

  it('keeps per-agent keys out of the upstream per-user list', async () => {
    await methods.createAgentApiKey({ userId: professor, name: 'site', agentId: 'agent_a' });
    await methods.createAgentApiKey({ userId: professor, name: 'personal' });
    const upstream = await methods.listAgentApiKeys(professor);
    expect(upstream.map((key) => key.name)).toEqual(['personal']);
  });

  it('lists and deletes only within the given agents', async () => {
    const a = await methods.createAgentApiKey({ userId: professor, name: 'a', agentId: 'agent_a' });
    await methods.createAgentApiKey({ userId: professor, name: 'b', agentId: 'agent_b' });
    expect((await methods.listAgentApiKeysForAgents(['agent_a'])).map((k) => k.name)).toEqual([
      'a',
    ]);
    expect(await methods.listAgentApiKeysForAgents([])).toEqual([]);
    expect(await methods.deleteAgentApiKeyForAgents(a.id, ['agent_b'])).toBe(false);
    expect(await methods.deleteAgentApiKeyForAgents(a.id, ['agent_a'])).toBe(true);
    expect(await methods.validateAgentApiKey(a.key)).toBeNull();
  });
});

describe('app keys', () => {
  const student = new mongoose.Types.ObjectId();
  const appKey = (name = 'FIN 300 Study Hub', userId = professor) =>
    methods.createAgentApiKey({ userId, name, kind: 'app' });

  it('listAgentApiKeys excludes app keys', async () => {
    await methods.createAgentApiKey({ userId: professor, name: 'personal' });
    const app = await appKey();
    expect((await methods.listAgentApiKeys(professor)).map((k) => k.name)).toEqual(['personal']);
    expect(await methods.getAgentApiKeyById(app.id, professor)).toBeNull();
    expect(await methods.deleteAgentApiKey(app.id, professor)).toBe(false);
    expect(await methods.validateAgentApiKey(app.key)).not.toBeNull();
  });

  it('validateAgentApiKey returns kind, agentIds and usage fields', async () => {
    const app = await appKey();
    await methods.addAppKeyRef(app.id, 'agentIds', 'agent_x');
    await methods.addAppKeyTokens(app.id, 120, '2026-12-14');
    expect(await methods.validateAgentApiKey(app.key)).toMatchObject({
      kind: 'app',
      agentIds: ['agent_x'],
      fileIds: [],
      usageDay: '2026-12-14',
      usageTokens: 120,
    });
  });

  it('regenerateAppKey replaces the secret and keeps _id and agentIds', async () => {
    const app = await appKey();
    await methods.addAppKeyRef(app.id, 'agentIds', 'agent_x');
    const fresh = await methods.regenerateAppKey(app.id, String(professor));
    expect(fresh?.key).toMatch(/^sk-/);
    expect(fresh?.key).not.toBe(app.key);
    expect(await methods.validateAgentApiKey(app.key)).toBeNull();
    const validated = await methods.validateAgentApiKey(fresh?.key ?? '');
    expect(String(validated?.keyId)).toBe(app.id);
    expect(validated?.agentIds).toEqual(['agent_x']);
    expect(await methods.regenerateAppKey(app.id, String(student))).toBeNull();
    expect(await methods.regenerateAppKey(app.id, null)).not.toBeNull();
  });

  it('addAppKeyTokens restarts the counter on a new day', async () => {
    const app = await appKey();
    await methods.addAppKeyTokens(app.id, 100, '2026-12-14');
    await methods.addAppKeyTokens(app.id, 50, '2026-12-14');
    expect(await methods.getAppKey(app.id)).toMatchObject({
      usageDay: '2026-12-14',
      usageTokens: 150,
    });
    await methods.addAppKeyTokens(app.id, 70, '2026-12-15');
    expect(await methods.getAppKey(app.id)).toMatchObject({
      usageDay: '2026-12-15',
      usageTokens: 70,
    });
  });

  it('updateAppKey with null audience unsets it', async () => {
    const app = await methods.createAgentApiKey({
      userId: professor,
      name: 'old',
      kind: 'app',
      audience: '11111111-2222-3333-4444-555555555555',
    });
    expect(
      await methods.updateAppKey(app.id, String(professor), { name: 'new', audience: null }),
    ).toBe(true);
    const updated = await methods.getAppKey(app.id);
    expect(updated?.name).toBe('new');
    expect(updated?.audience).toBeUndefined();
    expect(await methods.updateAppKey(app.id, String(student), { name: 'x', audience: null })).toBe(
      false,
    );
  });

  it('deleteAppKey with another userId returns false', async () => {
    const app = await appKey();
    expect(await methods.deleteAppKey(app.id, String(student))).toBe(false);
    expect(await methods.deleteAppKey(app.id, String(professor))).toBe(true);
    expect(await methods.getAppKey(app.id)).toBeNull();
  });

  it('lists app keys per owner or all, and never lists other kinds', async () => {
    await appKey('mine');
    await appKey('theirs', student);
    await methods.createAgentApiKey({ userId: professor, name: 'site', agentId: 'agent_a' });
    await methods.createAgentApiKey({ userId: professor, name: 'personal' });
    expect((await methods.listAppKeys({ userId: String(professor) })).map((k) => k.name)).toEqual([
      'mine',
    ]);
    expect((await methods.listAppKeys({})).map((k) => k.name).sort()).toEqual(['mine', 'theirs']);
  });

  it('setAppKeyCap sets and clears the override; refs add and remove', async () => {
    const app = await appKey();
    expect(await methods.setAppKeyCap(app.id, 250000)).toBe(true);
    expect((await methods.getAppKey(app.id))?.dailyTokenCap).toBe(250000);
    await methods.setAppKeyCap(app.id, null);
    expect((await methods.getAppKey(app.id))?.dailyTokenCap).toBeUndefined();
    await methods.addAppKeyRef(app.id, 'fileIds', 'file_1');
    await methods.addAppKeyRef(app.id, 'fileIds', 'file_1');
    expect((await methods.getAppKey(app.id))?.fileIds).toEqual(['file_1']);
    await methods.removeAppKeyRef(app.id, 'fileIds', 'file_1');
    expect((await methods.getAppKey(app.id))?.fileIds).toEqual([]);
  });

  it('releaseAppKeyAgent takes the agent off that person’s app keys only', async () => {
    const mine = await appKey('mine');
    const theirs = await appKey('theirs', student);
    for (const key of [mine, theirs]) {
      await methods.addAppKeyRef(key.id, 'agentIds', 'agent_x');
      await methods.addAppKeyRef(key.id, 'agentIds', 'agent_y');
    }
    await methods.releaseAppKeyAgent(String(professor), 'agent_x');
    expect((await methods.getAppKey(mine.id))?.agentIds).toEqual(['agent_y']);
    expect((await methods.getAppKey(theirs.id))?.agentIds).toEqual(['agent_x', 'agent_y']);
  });
});
