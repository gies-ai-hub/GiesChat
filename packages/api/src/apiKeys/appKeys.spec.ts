import type { Response } from 'express';
import type { AppKeyRecord, IUser } from '@librechat/data-schemas';
import type { ServerRequest } from '~/types/http';
import type { AppKeyHandlerDeps } from './appKeys';
import { createAppKeyHandlers } from './appKeys';
import { chicagoDay } from './agentKeyAuth';

jest.mock('@librechat/data-schemas', () => ({
  ...jest.requireActual('@librechat/data-schemas'),
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const PROF = '64b000000000000000000001';
const ADMIN = '64b000000000000000000002';
const KEY_A = '64b0000000000000000000a1';
const KEY_B = '64b0000000000000000000b2';
const AUDIENCE = '11111111-2222-3333-4444-555555555555';
const created = new Date('2026-12-01T00:00:00Z');

const record = (id: string, userId: string, extra: Partial<AppKeyRecord> = {}): AppKeyRecord => ({
  id,
  name: `Key ${id.slice(-2)}`,
  keyPrefix: 'sk-abcde',
  createdAt: created,
  userId,
  kind: 'app',
  agentIds: [],
  fileIds: [],
  usageTokens: 0,
  ...extra,
});

function makeDeps(admins: string[] = [ADMIN]): AppKeyHandlerDeps {
  const keys = [
    record(KEY_A, PROF, {
      agentIds: ['agent_x', 'agent_y', 'agent_gone'],
      usageDay: chicagoDay(),
      usageTokens: 412000,
      lastUsedAt: created,
    }),
    record(KEY_B, ADMIN, {
      audience: AUDIENCE,
      dailyTokenCap: 50000,
      usageDay: '2000-01-01',
      usageTokens: 9,
    }),
  ];
  return {
    listAppKeys: jest.fn(async ({ userId }) =>
      keys.filter((k) => userId == null || k.userId === userId),
    ),
    getAppKey: jest.fn(async (id: string) => keys.find((k) => k.id === id) ?? null),
    createAgentApiKey: jest.fn(async (data) => ({
      id: KEY_B,
      name: data.name,
      keyPrefix: 'sk-new12',
      key: 'sk-new12-secret',
      createdAt: created,
      kind: 'app' as const,
      audience: data.audience,
    })),
    updateAppKey: jest.fn(async (id, userId) =>
      keys.some((k) => k.id === id && k.userId === userId),
    ),
    regenerateAppKey: jest.fn(async () => ({ key: 'sk-fresh-secret', keyPrefix: 'sk-fresh' })),
    deleteAppKey: jest.fn(async () => true),
    setAppKeyCap: jest.fn(async () => true),
    getAgents: jest.fn(
      async () =>
        [
          {
            id: 'agent_x',
            name: 'Study Hub',
            model: 'gpt-6-luna',
            tool_resources: { context: { file_ids: ['f1', 'f2'] } },
          },
          { id: 'agent_y', name: 'Coach', model: 'claude-sonnet-5-5' },
        ] as never,
    ),
    findUsers: jest.fn(
      async () =>
        [
          { _id: PROF, name: 'Dana Prof' },
          { _id: ADMIN, name: 'Ada Admin' },
        ] as never,
    ),
    aggregateAppKeyUsage: jest.fn(async () => ({
      byKey: [{ apiKeyId: KEY_A, tokensIn: 900, tokensOut: 100, conversations: 3, users: 2 }],
      byAgent: [
        {
          apiKeyId: KEY_A,
          agentId: 'agent_x',
          tokensIn: 800,
          tokensOut: 90,
          conversations: 2,
          users: 2,
        },
        {
          apiKeyId: KEY_A,
          agentId: 'agent_y',
          tokensIn: 100,
          tokensOut: 10,
          conversations: 1,
          users: 1,
        },
      ],
    })),
    isAgentAdmin: jest.fn(async (user: IUser) => admins.includes(String(user._id))),
    usageAvailable: jest.fn(async () => true),
    defaultDailyTokenCap: 1_000_000,
  };
}

const userReq = (userId: string, extra: Record<string, unknown> = {}) =>
  ({
    user: { _id: userId, id: userId, name: 'x' },
    params: {},
    query: {},
    body: {},
    ...extra,
  }) as unknown as ServerRequest;

function makeRes() {
  const res = { status: jest.fn(), json: jest.fn() } as unknown as Response & {
    status: jest.Mock;
    json: jest.Mock;
  };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res;
}

const sent = (res: ReturnType<typeof makeRes>) => ({
  status: res.status.mock.calls[0]?.[0] as number,
  body: res.json.mock.calls[0]?.[0],
});

describe('createAppKeyHandlers', () => {
  it("list returns only the caller's keys with usage folded per agent", async () => {
    const deps = makeDeps();
    const res = makeRes();
    await createAppKeyHandlers(deps).listAppKeys(userReq(PROF, { query: { days: '7' } }), res);
    const { status, body } = sent(res);
    expect(status).toBe(200);
    expect(deps.listAppKeys).toHaveBeenCalledWith({ userId: PROF });
    const since = (deps.aggregateAppKeyUsage as jest.Mock).mock.calls[0][0].since as Date;
    expect(Math.round((Date.now() - since.getTime()) / 86400000)).toBe(7);
    expect(body).toMatchObject({
      usageAvailable: true,
      defaultDailyTokenCap: 1_000_000,
      isAdmin: false,
    });
    expect(body.keys).toHaveLength(1);
    expect(body.keys[0]).toEqual({
      id: KEY_A,
      name: 'Key a1',
      keyPrefix: 'sk-abcde',
      audience: null,
      lastUsedAt: created.toISOString(),
      createdAt: created.toISOString(),
      mine: true,
      dailyTokenCap: 1_000_000,
      capIsDefault: true,
      tokensToday: 412000,
      tokensIn: 900,
      tokensOut: 100,
      conversations: 3,
      users: 2,
      agents: [
        {
          id: 'agent_x',
          name: 'Study Hub',
          model: 'gpt-6-luna',
          documents: 2,
          tokensIn: 800,
          tokensOut: 90,
          conversations: 2,
        },
        {
          id: 'agent_y',
          name: 'Coach',
          model: 'claude-sonnet-5-5',
          documents: 0,
          tokensIn: 100,
          tokensOut: 10,
          conversations: 1,
        },
      ],
    });
  });

  it('view=admin needs manage:agents', async () => {
    const refused = makeRes();
    await createAppKeyHandlers(makeDeps()).listAppKeys(
      userReq(PROF, { query: { view: 'admin' } }),
      refused,
    );
    expect(sent(refused).status).toBe(403);

    const deps = makeDeps();
    const res = makeRes();
    await createAppKeyHandlers(deps).listAppKeys(userReq(ADMIN, { query: { view: 'admin' } }), res);
    const { body } = sent(res);
    expect(deps.listAppKeys).toHaveBeenCalledWith({});
    expect(body.isAdmin).toBe(true);
    expect(body.keys.map((k: { owner: unknown }) => k.owner)).toEqual([
      { id: PROF, name: 'Dana Prof' },
      { id: ADMIN, name: 'Ada Admin' },
    ]);
    expect(body.keys[1]).toMatchObject({
      dailyTokenCap: 50000,
      capIsDefault: false,
      tokensToday: 0,
      audience: AUDIENCE,
    });
    expect(body.keys.map((k: { mine: boolean }) => k.mine)).toEqual([false, true]);
  });

  it('reports usage as unavailable when transactions are off', async () => {
    const deps = makeDeps();
    (deps.usageAvailable as jest.Mock).mockResolvedValue(false);
    const res = makeRes();
    await createAppKeyHandlers(deps).listAppKeys(userReq(PROF), res);
    expect(deps.aggregateAppKeyUsage).not.toHaveBeenCalled();
    expect(sent(res).body).toMatchObject({ usageAvailable: false });
    expect(sent(res).body.keys[0].tokensToday).toBe(412000);
  });

  it('create without audience makes an anyone key', async () => {
    const deps = makeDeps();
    const res = makeRes();
    await createAppKeyHandlers(deps).createAppKey(
      userReq(PROF, { body: { name: '  FIN 300 Study Hub ', audience: null } }),
      res,
    );
    expect(deps.createAgentApiKey).toHaveBeenCalledWith({
      userId: PROF,
      name: 'FIN 300 Study Hub',
      kind: 'app',
    });
    expect(sent(res).status).toBe(201);
    expect(sent(res).body).toMatchObject({
      key: 'sk-new12-secret',
      appKey: {
        name: 'FIN 300 Study Hub',
        audience: null,
        agents: [],
        tokensToday: 0,
        dailyTokenCap: 1_000_000,
      },
    });
  });

  it('rejects a bad Entra app id', async () => {
    const res = makeRes();
    await createAppKeyHandlers(makeDeps()).createAppKey(
      userReq(PROF, { body: { name: 'x', audience: 'not-a-guid' } }),
      res,
    );
    expect(sent(res)).toMatchObject({ status: 400, body: { field: 'audience' } });

    const empty = makeRes();
    await createAppKeyHandlers(makeDeps()).createAppKey(
      userReq(PROF, { body: { name: '' } }),
      empty,
    );
    expect(sent(empty)).toMatchObject({ status: 400, body: { field: 'name' } });
  });

  it("update changes name and audience on the caller's own key only", async () => {
    const deps = makeDeps();
    const res = makeRes();
    await createAppKeyHandlers(deps).updateAppKey(
      userReq(PROF, {
        params: { key_id: KEY_A },
        body: { name: 'Renamed', audience: AUDIENCE.toUpperCase() },
      }),
      res,
    );
    expect(deps.updateAppKey).toHaveBeenCalledWith(KEY_A, PROF, {
      name: 'Renamed',
      audience: AUDIENCE,
    });
    expect(sent(res).status).toBe(200);

    const other = makeRes();
    await createAppKeyHandlers(deps).updateAppKey(
      userReq(ADMIN, { params: { key_id: KEY_A }, body: { name: 'Mine now', audience: null } }),
      other,
    );
    expect(sent(other).status).toBe(404);
  });

  it('regenerate by a non-owner non-admin → 404', async () => {
    const deps = makeDeps([]);
    const res = makeRes();
    await createAppKeyHandlers(deps).regenerateAppKey(
      userReq(PROF, { params: { key_id: KEY_B } }),
      res,
    );
    expect(sent(res).status).toBe(404);
    expect(deps.regenerateAppKey).not.toHaveBeenCalled();

    const own = makeRes();
    await createAppKeyHandlers(deps).regenerateAppKey(
      userReq(PROF, { params: { key_id: KEY_A } }),
      own,
    );
    expect(sent(own)).toEqual({
      status: 200,
      body: { key: 'sk-fresh-secret', keyPrefix: 'sk-fresh' },
    });

    const admin = makeRes();
    await createAppKeyHandlers(makeDeps()).regenerateAppKey(
      userReq(ADMIN, { params: { key_id: KEY_A } }),
      admin,
    );
    expect(sent(admin).status).toBe(200);

    const bad = makeRes();
    await createAppKeyHandlers(deps).regenerateAppKey(
      userReq(PROF, { params: { key_id: '{"$ne":1}' } }),
      bad,
    );
    expect(sent(bad).status).toBe(404);
  });

  it('cap is admin-only and rejects 5000', async () => {
    const deps = makeDeps();
    const notAdmin = makeRes();
    await createAppKeyHandlers(deps).setAppKeyCap(
      userReq(PROF, { params: { key_id: KEY_A }, body: { dailyTokenCap: 200000 } }),
      notAdmin,
    );
    expect(sent(notAdmin).status).toBe(403);

    const low = makeRes();
    await createAppKeyHandlers(deps).setAppKeyCap(
      userReq(ADMIN, { params: { key_id: KEY_A }, body: { dailyTokenCap: 5000 } }),
      low,
    );
    expect(sent(low)).toMatchObject({ status: 400, body: { field: 'dailyTokenCap' } });

    const ok = makeRes();
    await createAppKeyHandlers(deps).setAppKeyCap(
      userReq(ADMIN, { params: { key_id: KEY_A }, body: { dailyTokenCap: null } }),
      ok,
    );
    expect(deps.setAppKeyCap).toHaveBeenCalledWith(KEY_A, null);
    expect(sent(ok).status).toBe(200);
  });

  it('delete leaves agents alone', async () => {
    const deps = makeDeps();
    const res = makeRes();
    await createAppKeyHandlers(deps).revokeAppKey(
      userReq(PROF, { params: { key_id: KEY_A } }),
      res,
    );
    expect(deps.deleteAppKey).toHaveBeenCalledWith(KEY_A, null);
    expect(sent(res)).toEqual({ status: 200, body: { deleted: true } });
    expect(deps.getAgents).not.toHaveBeenCalled();
  });
});
