import type { Response } from 'express';
import type { IUser } from '@librechat/data-schemas';
import type { AgentKeyAuthDeps, AgentKeyRequest } from './agentKeyAuth';
import {
  createAgentKeyAuth,
  createAgentKeyModel,
  resolveAllowedModels,
  agentKeyModelList,
  chicagoDay,
  createAgentKeyGuest,
} from './agentKeyAuth';

jest.mock('@librechat/data-schemas', () => ({
  ...jest.requireActual('@librechat/data-schemas'),
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const AUDIENCE = '11111111-2222-3333-4444-555555555555';
const student = {
  _id: 'u1',
  email: 'sam@illinois.edu',
  idOnTheSource: 'oid-1',
} as unknown as IUser;

function makeDeps(overrides: Partial<AgentKeyAuthDeps> = {}): AgentKeyAuthDeps {
  return {
    validateAgentApiKey: jest.fn().mockResolvedValue({
      userId: 'prof',
      keyId: 'key-1',
      name: 'BADM 350 site',
      agentId: 'agent_a',
      audience: AUDIENCE,
    }),
    getAgent: jest
      .fn()
      .mockResolvedValue({ _id: 'db-a', id: 'agent_a', author: 'prof', createdVia: 'dashboard' }),
    verifyUserToken: jest
      .fn()
      .mockResolvedValue({ oid: 'oid-1', email: 'sam@illinois.edu', name: 'Sam' }),
    findUser: jest.fn(async (filter: Record<string, unknown>) =>
      filter.idOnTheSource === 'oid-1' ? ({ ...student } as IUser) : null,
    ),
    createUser: jest.fn(async (data: Partial<IUser>) => ({ _id: 'new', ...data }) as IUser),
    canViewAgent: jest.fn().mockResolvedValue(false),
    grantAgentView: jest.fn().mockResolvedValue(undefined),
    openidIssuer: 'https://login.microsoftonline.com/tenant/v2.0',
    ...overrides,
  };
}

function makeReq(body: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  return {
    headers: {
      authorization: 'Bearer sk-abc',
      'x-gieschat-user-token': 'id-token',
      ...headers,
    },
    body,
  } as unknown as AgentKeyRequest;
}

function makeRes() {
  const res = { status: jest.fn(), json: jest.fn() } as unknown as Response & {
    status: jest.Mock;
    json: jest.Mock;
  };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res;
}

const errorCode = (res: ReturnType<typeof makeRes>) => res.json.mock.calls[0][0].error.code;

describe('createAgentKeyAuth', () => {
  it('leaves requests without a bearer key to upstream auth', async () => {
    const next = jest.fn();
    const req = makeReq({}, { authorization: '' });
    await createAgentKeyAuth(makeDeps())(req, makeRes(), next);
    expect(next).toHaveBeenCalled();
    expect(req.agentKey).toBeUndefined();
  });

  it('leaves upstream per-user keys to upstream auth', async () => {
    const deps = makeDeps({
      validateAgentApiKey: jest.fn().mockResolvedValue({ userId: 'u', keyId: 'k', name: 'mine' }),
    });
    const next = jest.fn();
    const req = makeReq();
    await createAgentKeyAuth(deps)(req, makeRes(), next);
    expect(next).toHaveBeenCalled();
    expect(req.agentKey).toBeUndefined();
  });

  it('runs as the student, on the key agent, granting VIEW', async () => {
    const deps = makeDeps();
    const next = jest.fn();
    const req = makeReq({ model: 'gpt-6.2-sol', input: 'hi' });
    await createAgentKeyAuth(deps)(req, makeRes(), next);
    expect(next).toHaveBeenCalled();
    expect(req.user?.id).toBe('u1');
    expect(req.body.model).toBe('agent_a');
    expect(req.agentKey).toMatchObject({
      id: 'key-1',
      name: 'BADM 350 site',
      agentId: 'agent_a',
      requestedModel: 'gpt-6.2-sol',
      model: null,
    });
    expect(deps.verifyUserToken).toHaveBeenCalledWith('id-token', AUDIENCE);
    expect(deps.grantAgentView).toHaveBeenCalledWith({
      userId: 'u1',
      agentDbId: 'db-a',
      grantedBy: 'prof',
    });
  });

  it('never rewrites the grant of someone who can already open the agent', async () => {
    /** The professor testing their own site: an upsert to VIEW would demote their OWNER entry. */
    const deps = makeDeps({ canViewAgent: jest.fn().mockResolvedValue(true) });
    const next = jest.fn();
    await createAgentKeyAuth(deps)(makeReq(), makeRes(), next);
    expect(next).toHaveBeenCalled();
    expect(deps.canViewAgent).toHaveBeenCalledWith({
      userId: 'u1',
      role: undefined,
      agentDbId: 'db-a',
    });
    expect(deps.grantAgentView).not.toHaveBeenCalled();
  });

  it('drops caller fields that would prime skills or reconfigure the agent', async () => {
    const req = makeReq({
      input: 'hi',
      manualSkills: ['read-my-mail'],
      ephemeralAgent: { skills: true, mcp: ['ms365-outlook'] },
    });
    await createAgentKeyAuth(makeDeps())(req, makeRes(), jest.fn());
    expect(req.body).toEqual({ input: 'hi', model: 'agent_a' });
  });

  it("treats the key agent id in `model` as the agent's own model", async () => {
    const req = makeReq({ model: 'agent_a' });
    await createAgentKeyAuth(makeDeps())(req, makeRes(), jest.fn());
    expect(req.agentKey?.requestedModel).toBeNull();
  });

  it('refuses a dashboard management key: it manages its agent and never chats', async () => {
    const deps = makeDeps({
      validateAgentApiKey: jest.fn().mockResolvedValue({
        userId: 'prof',
        keyId: 'mk-1',
        name: 'Syllabus sync',
        agentId: 'agent_a',
        kind: 'manage',
      }),
    });
    const res = makeRes();
    const next = jest.fn();
    await createAgentKeyAuth(deps)(makeReq({ model: 'agent_a', input: 'hi' }), res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
    expect(errorCode(res)).toBe('manage_key');
    expect(deps.verifyUserToken).not.toHaveBeenCalled();
  });

  it('refuses another agent', async () => {
    const res = makeRes();
    await createAgentKeyAuth(makeDeps())(makeReq({ model: 'agent_other' }), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(403);
    expect(errorCode(res)).toBe('key_wrong_agent');
  });

  it('refuses a deleted or non-dashboard agent', async () => {
    const res = makeRes();
    const deps = makeDeps({ getAgent: jest.fn().mockResolvedValue(null) });
    await createAgentKeyAuth(deps)(makeReq(), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(401);
    expect(errorCode(res)).toBe('invalid_api_key');
  });

  it.each([
    ['missing', makeReq({}, { 'x-gieschat-user-token': '' }), makeDeps()],
    [
      'invalid',
      makeReq(),
      makeDeps({ verifyUserToken: jest.fn().mockRejectedValue(new Error('jwt audience invalid')) }),
    ],
    [
      'oid-less',
      makeReq(),
      makeDeps({ verifyUserToken: jest.fn().mockResolvedValue({ email: 'x@illinois.edu' }) }),
    ],
  ])('refuses a %s student token', async (_label, req, deps) => {
    const res = makeRes();
    await createAgentKeyAuth(deps)(req, res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(401);
    expect(errorCode(res)).toBe('invalid_user_token');
  });

  it('creates a first-timer the way a first SSO login would, without openidId', async () => {
    const deps = makeDeps({ findUser: jest.fn().mockResolvedValue(null) });
    const req = makeReq();
    await createAgentKeyAuth(deps)(req, makeRes(), jest.fn());
    const created = (deps.createUser as jest.Mock).mock.calls[0][0];
    expect(created).toMatchObject({
      provider: 'openid',
      email: 'sam@illinois.edu',
      idOnTheSource: 'oid-1',
      openidIssuer: 'https://login.microsoftonline.com/tenant/v2.0',
      emailVerified: true,
    });
    expect(created.openidId).toBeUndefined();
    expect(req.user?.id).toBe('new');
  });

  it('never merges two directory objects that share an email', async () => {
    const deps = makeDeps({
      findUser: jest.fn(async (filter: Record<string, unknown>) =>
        filter.email ? ({ _id: 'other', idOnTheSource: 'oid-2' } as unknown as IUser) : null,
      ),
    });
    const res = makeRes();
    await createAgentKeyAuth(deps)(makeReq(), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(401);
    expect(deps.createUser).not.toHaveBeenCalled();
  });

  it('never attaches a student to a password account that registered their address', async () => {
    const deps = makeDeps({
      findUser: jest.fn(async (filter: Record<string, unknown>) =>
        filter.email ? ({ _id: 'squatter', provider: 'local' } as unknown as IUser) : null,
      ),
    });
    const res = makeRes();
    await createAgentKeyAuth(deps)(makeReq(), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(401);
    expect(deps.createUser).not.toHaveBeenCalled();
  });

  it('applies the same rule when a racing create finds the address taken', async () => {
    let created = false;
    const deps = makeDeps({
      findUser: jest.fn(async (filter: Record<string, unknown>) =>
        created && filter.email
          ? ({ _id: 'squatter', provider: 'local' } as unknown as IUser)
          : null,
      ),
      createUser: jest.fn(async () => {
        created = true;
        throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
      }),
    });
    const res = makeRes();
    await createAgentKeyAuth(deps)(makeReq(), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it('survives two first requests racing to create the same student', async () => {
    let created = false;
    const deps = makeDeps({
      findUser: jest.fn(async (filter: Record<string, unknown>) =>
        created && filter.email
          ? ({ _id: 'raced', provider: 'openid', idOnTheSource: 'oid-1' } as unknown as IUser)
          : null,
      ),
      createUser: jest.fn(async () => {
        created = true;
        throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
      }),
    });
    const req = makeReq();
    const next = jest.fn();
    await createAgentKeyAuth(deps)(req, makeRes(), next);
    expect(next).toHaveBeenCalled();
    expect(req.user?.id).toBe('raced');
  });
});

describe('createAgentKeyModel', () => {
  const modelsConfig = {
    'Azure OpenAI': ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-5.5'],
    anthropic: ['claude-sonnet-5-5', 'claude-opus-4-8'],
    openAI: ['gpt-4o'],
  };
  const getModelsConfig = jest.fn().mockResolvedValue(modelsConfig);
  const config = { endpoints: { agents: { allowedProviders: ['Azure OpenAI', 'anthropic'] } } };

  it('lists agent-builder models without retired ones or other providers', () => {
    expect(resolveAllowedModels(modelsConfig, ['Azure OpenAI', 'anthropic'])).toEqual([
      { model: 'gpt-6-luna', provider: 'Azure OpenAI' },
      { model: 'gpt-6.2-sol', provider: 'Azure OpenAI' },
      { model: 'claude-sonnet-5-5', provider: 'anthropic' },
    ]);
  });

  it('never offers an admin-only model, even when its provider is allowed', () => {
    const withGies = { ...modelsConfig, 'GiesChat Course Agent': ['tinker://run/gies-chat-01'] };
    const providers = ['Azure OpenAI', 'GiesChat Course Agent'];
    expect(resolveAllowedModels(withGies, providers).map((m) => m.provider)).not.toContain(
      'GiesChat Course Agent',
    );
  });

  it('resolves an allowed model and 404s a retired one', async () => {
    const ok = {
      agentKey: { requestedModel: 'claude-sonnet-5-5' },
      config,
    } as unknown as AgentKeyRequest;
    const next = jest.fn();
    await createAgentKeyModel({ getModelsConfig })(ok, makeRes(), next);
    expect(next).toHaveBeenCalled();
    expect(ok.agentKey?.model).toEqual({ model: 'claude-sonnet-5-5', provider: 'anthropic' });
    expect(agentKeyModelList(ok.agentKey!).data.map((entry) => entry.id)).toContain('gpt-6-luna');

    const retired = {
      agentKey: { requestedModel: 'claude-opus-4-8' },
      config,
    } as unknown as AgentKeyRequest;
    const res = makeRes();
    await createAgentKeyModel({ getModelsConfig })(retired, res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(404);
    expect(errorCode(res)).toBe('model_not_found');
  });

  it('does nothing for requests that are not agent-key requests', async () => {
    const next = jest.fn();
    await createAgentKeyModel({ getModelsConfig })(
      { config } as unknown as AgentKeyRequest,
      makeRes(),
      next,
    );
    expect(next).toHaveBeenCalled();
  });
});

describe('createAgentKeyAuth: app keys', () => {
  const today = chicagoDay();
  const appAgents = [
    { _id: 'db-x', id: 'agent_x', name: 'Study Hub', author: 'prof', createdVia: 'dashboard' },
    { _id: 'db-y', id: 'agent_y', name: 'Coach', author: 'prof', createdVia: 'dashboard' },
  ];
  const guests = new Map<string, IUser>();

  function appDeps(key: Record<string, unknown> = {}, overrides: Partial<AgentKeyAuthDeps> = {}) {
    guests.clear();
    return makeDeps({
      validateAgentApiKey: jest.fn().mockResolvedValue({
        userId: 'prof',
        keyId: 'app-1',
        name: 'FIN 300 app',
        kind: 'app',
        agentIds: ['agent_x', 'agent_y'],
        fileIds: [],
        usageTokens: 0,
        ...key,
      }),
      getAgents: jest.fn(async (filter: Record<string, unknown>) =>
        appAgents.filter((agent) => (filter.id as { $in: string[] }).$in.includes(agent.id)),
      ),
      findOrCreateApiGuest: jest.fn(async (keyId: string, user: string | null, create = true) => {
        const id = `${keyId}:${user ?? ''}`;
        if (!guests.has(id)) {
          if (!create) {
            return null;
          }
          guests.set(id, {
            _id: `guest-${guests.size + 1}`,
            provider: 'guest',
          } as unknown as IUser);
        }
        return { ...guests.get(id) } as IUser;
      }),
      defaultDailyTokenCap: 1000,
      ...overrides,
    });
  }

  const anyone = (body: Record<string, unknown>) =>
    makeReq({ model: 'agent_x', input: 'hi', ...body }, { 'x-gieschat-user-token': '' });

  /** Auth, then (where the rate limiters sit in the routers) the guest step. */
  async function run(deps: AgentKeyAuthDeps, req: AgentKeyRequest) {
    const res = makeRes();
    const authed = jest.fn();
    await createAgentKeyAuth(deps)(req, res, authed);
    const next = jest.fn();
    if (authed.mock.calls.length > 0) {
      await createAgentKeyGuest(deps)(req, res, next);
    }
    return { res, next };
  }

  it('app key: anyone key chats as a guest per user', async () => {
    const deps = appDeps();
    const first = anyone({ user: 'u1' });
    const again = anyone({ user: 'u1' });
    const other = anyone({ user: 'u2' });
    for (const req of [first, again, other]) {
      const { next } = await run(deps, req);
      expect(next).toHaveBeenCalled();
    }
    expect(first.user?.id).toBe(again.user?.id);
    expect(other.user?.id).not.toBe(first.user?.id);
    expect(first.agentKey).toMatchObject({
      kind: 'app',
      agentId: 'agent_x',
      sharedUser: false,
      requestedModel: null,
    });
    expect(first.body.model).toBe('agent_x');
    expect(first.body.user).toBeUndefined();
    expect(deps.findOrCreateApiGuest).toHaveBeenCalledWith('app-1', 'u1', true);
    expect(deps.grantAgentView).toHaveBeenCalledWith(
      expect.objectContaining({ agentDbId: 'db-x', grantedBy: 'prof' }),
    );
  });

  it('app key without user shares one guest and sets sharedUser', async () => {
    const deps = appDeps();
    const req = anyone({ model: 'agent_y' });
    await run(deps, req);
    expect(deps.findOrCreateApiGuest).toHaveBeenCalledWith('app-1', null, true);
    expect(req.agentKey).toMatchObject({ agentId: 'agent_y', sharedUser: true });
  });

  it('app key refuses an Illinois token on an anyone key', async () => {
    const res = makeRes();
    const next = jest.fn();
    await createAgentKeyAuth(appDeps())(makeReq({ model: 'agent_x', input: 'hi' }), res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(400);
    expect(errorCode(res)).toBe('user_token_not_accepted');
  });

  it.each([[123], [{}], [''], ['x'.repeat(129)]])(
    'app key rejects malformed user %p',
    async (user) => {
      const res = makeRes();
      await createAgentKeyAuth(appDeps())(anyone({ user }), res, jest.fn());
      expect(res.status).toHaveBeenCalledWith(400);
      expect(errorCode(res)).toBe('invalid_user');
    },
  );

  it("app key: model must be one of the key's agents", async () => {
    const bodies: unknown[] = [];
    for (const model of ['agent_builder', 'agent_missing', 'gpt-6-luna']) {
      const res = makeRes();
      const next = jest.fn();
      await createAgentKeyAuth(appDeps())(anyone({ model }), res, next);
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(404);
      expect(errorCode(res)).toBe('model_not_found');
      bodies.push(res.json.mock.calls[0][0].error.type);
    }
    expect(new Set(bodies).size).toBe(1);
  });

  it('app key at the cap is refused', async () => {
    const res = makeRes();
    const next = jest.fn();
    await createAgentKeyAuth(appDeps({ usageDay: today, usageTokens: 1000 }))(
      anyone({}),
      res,
      next,
    );
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(429);
    expect(errorCode(res)).toBe('daily_cap_reached');

    const yesterday = jest.fn();
    await createAgentKeyAuth(appDeps({ usageDay: '2000-01-01', usageTokens: 5000 }))(
      anyone({}),
      makeRes(),
      yesterday,
    );
    expect(yesterday).toHaveBeenCalled();

    const override = makeRes();
    await createAgentKeyAuth(appDeps({ usageDay: today, usageTokens: 1500, dailyTokenCap: 2000 }))(
      anyone({}),
      override,
      jest.fn(),
    );
    expect(override.status).not.toHaveBeenCalled();
  });

  it('app key with an Entra app id checks the Illinois token as today', async () => {
    const deps = appDeps({ audience: AUDIENCE });
    const req = makeReq({ model: 'agent_x', input: 'hi', user: 'ignored' });
    const next = jest.fn();
    await createAgentKeyAuth(deps)(req, makeRes(), next);
    expect(next).toHaveBeenCalled();
    expect(deps.verifyUserToken).toHaveBeenCalledWith('id-token', AUDIENCE);
    expect(req.user?.id).toBe('u1');
    expect(deps.findOrCreateApiGuest).not.toHaveBeenCalled();

    const missing = makeRes();
    await createAgentKeyAuth(appDeps({ audience: AUDIENCE }))(anyone({}), missing, jest.fn());
    expect(missing.status).toHaveBeenCalledWith(401);
    expect(errorCode(missing)).toBe('invalid_user_token');
  });

  const owner = { _id: 'prof', role: 'USER', provider: 'local' } as unknown as IUser;
  const withOwner = (deps: AgentKeyAuthDeps) => {
    deps.findUser = jest.fn(async (filter: Record<string, unknown>) =>
      filter._id === 'prof' ? ({ ...owner } as IUser) : null,
    );
    return deps;
  };
  const getReq = (path: string, query: Record<string, unknown> = {}, token = '') =>
    ({
      ...makeReq(undefined, { 'x-gieschat-user-token': token }),
      method: 'GET',
      path,
      body: undefined,
      query,
    }) as unknown as AgentKeyRequest;

  it('app key never falls through to upstream auth', async () => {
    const next = jest.fn();
    const req = getReq('/models');
    await createAgentKeyAuth(withOwner(appDeps()))(req, makeRes(), next);
    expect(next).toHaveBeenCalled();
    expect(req.agentKey).toMatchObject({ kind: 'app', agentId: '' });
    expect(req.agentKey?.agents.map((agent) => agent.id)).toEqual(['agent_x', 'agent_y']);
    expect(agentKeyModelList(req.agentKey!).data.map((entry) => entry.id)).toEqual([
      'agent_x',
      'agent_y',
    ]);
  });

  it('lists "auto" for app keys only, when both of its models are available', () => {
    const allowedModels = ['gpt-6-luna', 'gpt-6.2-sol'].map((model) => ({
      model,
      provider: 'Azure OpenAI',
    }));
    const ids = (kind: 'app' | 'agent', models = allowedModels) =>
      agentKeyModelList({ kind, agents: [], allowedModels: models } as never).data.map(
        (entry) => entry.id,
      );
    expect(ids('app')).toEqual(['auto', 'gpt-6-luna', 'gpt-6.2-sol']);
    expect(ids('app', allowedModels.slice(0, 1))).toEqual(['gpt-6-luna']);
    expect(ids('agent')).toEqual(['gpt-6-luna', 'gpt-6.2-sol']);
  });

  it('Illinois app key lists models with the key alone', async () => {
    const deps = withOwner(appDeps({ audience: AUDIENCE }));
    const req = getReq('/models');
    const next = jest.fn();
    await createAgentKeyAuth(deps)(req, makeRes(), next);
    expect(next).toHaveBeenCalled();
    expect(deps.verifyUserToken).not.toHaveBeenCalled();
    expect(req.user?.id).toBe('prof');
    expect(req.agentKey?.sharedUser).toBe(true);
    expect(deps.findOrCreateApiGuest).not.toHaveBeenCalled();
  });

  it('auth creates no guest; the guest step does, after the limiters', async () => {
    const deps = appDeps();
    const req = anyone({ user: 'u1' });
    const next = jest.fn();
    await createAgentKeyAuth(deps)(req, makeRes(), next);
    expect(next).toHaveBeenCalled();
    expect(deps.findOrCreateApiGuest).not.toHaveBeenCalled();
    expect(deps.grantAgentView).not.toHaveBeenCalled();
    expect(req.user).toBeUndefined();
    expect(req.agentKey).toMatchObject({ appUser: 'u1', sharedUser: false });
  });

  it('a GET never creates a guest', async () => {
    const deps = appDeps();
    const { res, next } = await run(deps, getReq('/resp_1', { user: 'never-chatted' }));
    expect(next).not.toHaveBeenCalled();
    expect(deps.findOrCreateApiGuest).toHaveBeenCalledWith('app-1', 'never-chatted', false);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(errorCode(res)).toBe('response_not_found');
  });

  it('the guest step leaves dashboard keys and Illinois users alone', async () => {
    const deps = appDeps();
    const next = jest.fn();
    await createAgentKeyGuest(deps)(
      { agentKey: { kind: 'agent' }, user: undefined } as unknown as AgentKeyRequest,
      makeRes(),
      next,
    );
    expect(next).toHaveBeenCalled();
    expect(deps.findOrCreateApiGuest).not.toHaveBeenCalled();
  });
});
