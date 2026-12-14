import type { Response } from 'express';
import type { IUser } from '@librechat/data-schemas';
import type { AppAgentDeps, AppKeyRequest } from './appAgents';
import {
  callHandler,
  createAppKeyAuth,
  pickAgentFields,
  createAppAgentHandlers,
} from './appAgents';

jest.mock('@librechat/data-schemas', () => ({
  ...jest.requireActual('@librechat/data-schemas'),
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

type Row = Record<string, unknown>;

const created = new Date('2026-12-01T00:00:00Z');
const agentRow = (id: string, extra: Row = {}): Row => ({
  _id: `db-${id}`,
  id,
  name: `Agent ${id}`,
  description: 'Helps with FIN 300',
  instructions: 'You are a study coach.',
  provider: 'openAI',
  model: 'gpt-6-luna',
  model_parameters: { temperature: 0.3 },
  conversation_starters: ['What is NPV?'],
  author: 'prof',
  tools: [],
  versions: [{}],
  tool_resources: { context: { file_ids: ['f-key', 'f-builder'] } },
  createdAt: created,
  updatedAt: created,
  ...extra,
});

function makeDeps(overrides: Partial<AppAgentDeps> = {}) {
  const agents: Row[] = [agentRow('agent_x'), agentRow('agent_other')];
  const deps: AppAgentDeps = {
    getAgent: jest.fn(
      async ({ id }: { id: string }) => (agents.find((a) => a.id === id) as never) ?? null,
    ),
    getAgents: jest.fn(async (filter: Row) => {
      const ids = (filter.id as { $in: string[] }).$in;
      return agents.filter((a) => ids.includes(a.id as string)) as never;
    }),
    getFiles: jest.fn(async (filter: Row) => {
      const ids = (filter.file_id as { $in: string[] }).$in;
      return [
        { file_id: 'f-key', filename: 'syllabus.pdf', bytes: 1200, createdAt: created },
        { file_id: 'f-builder', filename: 'notes.docx', bytes: 800, createdAt: created },
      ].filter((f) => ids.includes(f.file_id)) as never;
    }),
    getModelsConfig: jest.fn(async () => ({
      openAI: ['gpt-6-luna'],
      anthropic: ['claude-sonnet-5-5'],
    })),
    builder: {
      create: jest.fn(async (req, res) => {
        res.status(201).json(agentRow('agent_new', req.body));
      }),
      update: jest.fn(async (req, res) => {
        res.json(agentRow(req.params.id, req.body));
      }),
      delete: jest.fn(async (_req, res) => {
        res.json({ message: 'Agent deleted' });
      }),
    },
    processUpload: jest.fn(async (req) => ({
      status: 200,
      body: { file_id: req.file_id, filename: 'syllabus.pdf', bytes: 1200, createdAt: created },
    })),
    removeAgentFile: jest.fn(async () => undefined),
    addAppKeyRef: jest.fn(async () => undefined),
    removeAppKeyRef: jest.fn(async () => undefined),
    documentLimit: 100,
    ...overrides,
  };
  return deps;
}

function makeReq(extra: Row = {}): AppKeyRequest {
  return {
    user: { _id: 'prof', id: 'prof', role: 'USER' } as unknown as IUser & { id: string },
    appKey: { id: 'app-1', name: 'FIN 300 app', agentIds: ['agent_x'], fileIds: ['f-key'] },
    config: { endpoints: { agents: { allowedProviders: [] } } },
    headers: {},
    params: {},
    query: {},
    body: {},
    ...extra,
  } as unknown as AppKeyRequest;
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

const sent = (res: ReturnType<typeof makeRes>) => ({
  status: res.status.mock.calls[0]?.[0] ?? 200,
  body: res.json.mock.calls[0]?.[0],
});

describe('pickAgentFields', () => {
  it('pickAgentFields refuses tools by name', () => {
    expect(pickAgentFields({ name: 'x', tools: ['web_search'] })).toEqual({ error: 'tools' });
    expect(pickAgentFields({ model_parameters: { web_search: true } })).toEqual({
      error: 'model_parameters.web_search',
    });
    expect(pickAgentFields(['name'])).toEqual({ error: 'body' });
    expect(
      pickAgentFields({
        name: 'Coach',
        description: 'd',
        instructions: 'i',
        model: 'gpt-6-luna',
        model_parameters: { temperature: 0.2 },
        conversation_starters: ['Hi'],
      }),
    ).toEqual({
      fields: {
        name: 'Coach',
        description: 'd',
        instructions: 'i',
        model: 'gpt-6-luna',
        model_parameters: { temperature: 0.2 },
        conversation_starters: ['Hi'],
      },
    });
  });
});

describe('callHandler', () => {
  it('captures the status and body a handler sends', async () => {
    const result = await callHandler(async (_req, res) => {
      res.status(201).json({ ok: true });
    }, {} as never);
    expect(result).toEqual({ status: 201, body: { ok: true } });
  });
});

describe('createAppAgentHandlers', () => {
  it('createAgent rejects a model outside the allowed list', async () => {
    const deps = makeDeps();
    const res = makeRes();
    await createAppAgentHandlers(deps).createAgent(
      makeReq({ body: { name: 'Coach', model: 'gpt-2' } }),
      res,
    );
    expect(sent(res).status).toBe(400);
    expect(sent(res).body.error.code).toBe('model_not_allowed');
    expect(deps.builder.create).not.toHaveBeenCalled();
  });

  it('createAgent refuses an unsupported field by name', async () => {
    const res = makeRes();
    await createAppAgentHandlers(makeDeps()).createAgent(
      makeReq({ body: { name: 'Coach', model: 'gpt-6-luna', actions: [] } }),
      res,
    );
    expect(sent(res).status).toBe(400);
    expect(sent(res).body.error).toMatchObject({ code: 'unsupported_field', param: 'actions' });
  });

  it('creates with the matched provider and records the agent on the key', async () => {
    const deps = makeDeps();
    const res = makeRes();
    await createAppAgentHandlers(deps).createAgent(
      makeReq({ body: { name: 'Coach', model: 'claude-sonnet-5-5', instructions: 'Be brief.' } }),
      res,
    );
    const builderReq = (deps.builder.create as jest.Mock).mock.calls[0][0];
    expect(builderReq.body).toEqual({
      name: 'Coach',
      model: 'claude-sonnet-5-5',
      instructions: 'Be brief.',
      provider: 'anthropic',
      createdVia: 'dashboard',
    });
    expect(builderReq.user.id).toBe('prof');
    expect(deps.addAppKeyRef).toHaveBeenCalledWith('app-1', 'agentIds', 'agent_new');
    expect(sent(res).status).toBe(201);
    expect(sent(res).body).toMatchObject({ id: 'agent_new', object: 'agent', name: 'Coach' });
  });

  it.each(['getAgent', 'updateAgent', 'deleteAgent', 'listFiles'] as const)(
    '%s returns 404 for an agent not on the key',
    async (name) => {
      const deps = makeDeps();
      const res = makeRes();
      await createAppAgentHandlers(deps)[name](
        makeReq({ params: { id: 'agent_other' }, body: { name: 'x' } }),
        res,
      );
      expect(sent(res).status).toBe(404);
      expect(sent(res).body.error.code).toBe('agent_not_found');
      expect(deps.builder.update).not.toHaveBeenCalled();
      expect(deps.builder.delete).not.toHaveBeenCalled();
    },
  );

  it("listAgents returns only the key's agents in the public shape", async () => {
    const res = makeRes();
    await createAppAgentHandlers(makeDeps()).listAgents(makeReq(), res);
    const { body } = sent(res);
    expect(body.object).toBe('list');
    expect(body.data.map((a: Row) => a.id)).toEqual(['agent_x']);
    expect(body.data[0]).toEqual({
      id: 'agent_x',
      object: 'agent',
      name: 'Agent agent_x',
      description: 'Helps with FIN 300',
      instructions: 'You are a study coach.',
      model: 'gpt-6-luna',
      model_parameters: { temperature: 0.3 },
      conversation_starters: ['What is NPV?'],
      created_at: created.getTime() / 1000,
      updated_at: created.getTime() / 1000,
    });
  });

  it('updateAgent re-resolves the provider and saves through the builder', async () => {
    const deps = makeDeps();
    const res = makeRes();
    await createAppAgentHandlers(deps).updateAgent(
      makeReq({ params: { id: 'agent_x' }, body: { model: 'claude-sonnet-5-5' } }),
      res,
    );
    const builderReq = (deps.builder.update as jest.Mock).mock.calls[0][0];
    expect(builderReq.params).toEqual({ id: 'agent_x' });
    expect(builderReq.body).toEqual({ model: 'claude-sonnet-5-5', provider: 'anthropic' });
    expect(sent(res)).toMatchObject({
      status: 200,
      body: { id: 'agent_x', model: 'claude-sonnet-5-5' },
    });
  });

  it('deleteAgent deletes through the builder and drops it from the key', async () => {
    const deps = makeDeps();
    const res = makeRes();
    await createAppAgentHandlers(deps).deleteAgent(makeReq({ params: { id: 'agent_x' } }), res);
    expect(deps.builder.delete).toHaveBeenCalled();
    expect(deps.removeAppKeyRef).toHaveBeenCalledWith('app-1', 'agentIds', 'agent_x');
    expect(sent(res).body).toEqual({ id: 'agent_x', object: 'agent', deleted: true });
  });

  it('uploadFile refuses an agent not on the key', async () => {
    const deps = makeDeps();
    const res = makeRes();
    await createAppAgentHandlers(deps).uploadFile(
      makeReq({ body: { agent_id: 'agent_other' }, file: { path: '/tmp/x' }, file_id: 'f-new' }),
      res,
    );
    expect(sent(res).status).toBe(404);
    expect(deps.processUpload).not.toHaveBeenCalled();
  });

  it("refuses a document past the builder's per-agent limit", async () => {
    const deps = makeDeps({ documentLimit: 2 });
    const res = makeRes();
    await createAppAgentHandlers(deps).uploadFile(
      makeReq({ body: { agent_id: 'agent_x' }, file: { path: '/tmp/x' }, file_id: 'f-new' }),
      res,
    );
    expect(sent(res).status).toBe(400);
    expect(sent(res).body.error.code).toBe('too_many_documents');
    expect(deps.processUpload).not.toHaveBeenCalled();
  });

  it('records the file on success', async () => {
    const deps = makeDeps();
    const res = makeRes();
    const req = makeReq({
      body: { agent_id: 'agent_x', tool_resource: 'execute_code' },
      file: { path: '/tmp/x' },
      file_id: 'f-new',
    });
    await createAppAgentHandlers(deps).uploadFile(req, res);
    /** The builder's own form fields, which its upload checks read; the app's extras are gone. */
    expect(req.body).toEqual({
      agent_id: 'agent_x',
      file_id: 'f-new',
      endpoint: 'agents',
      tool_resource: 'context',
    });
    expect(deps.processUpload).toHaveBeenCalledWith(req, {
      agent_id: 'agent_x',
      tool_resource: 'context',
      endpoint: 'agents',
      file_id: 'f-new',
      temp_file_id: 'f-new',
    });
    expect(deps.addAppKeyRef).toHaveBeenCalledWith('app-1', 'fileIds', 'f-new');
    expect(sent(res)).toEqual({
      status: 201,
      body: {
        id: 'f-new',
        object: 'file',
        agent_id: 'agent_x',
        filename: 'syllabus.pdf',
        bytes: 1200,
        created_at: created.getTime() / 1000,
      },
    });
  });

  it('listFiles returns only files this key uploaded', async () => {
    const res = makeRes();
    await createAppAgentHandlers(makeDeps()).listFiles(makeReq({ params: { id: 'agent_x' } }), res);
    expect(sent(res).body.data.map((f: Row) => f.id)).toEqual(['f-key']);
  });

  it('deleteFile removes only a file this key uploaded', async () => {
    const deps = makeDeps();
    const missing = makeRes();
    await createAppAgentHandlers(deps).deleteFile(
      makeReq({ params: { file_id: 'f-builder' } }),
      missing,
    );
    expect(sent(missing).status).toBe(404);
    expect(deps.removeAgentFile).not.toHaveBeenCalled();

    const res = makeRes();
    await createAppAgentHandlers(deps).deleteFile(makeReq({ params: { file_id: 'f-key' } }), res);
    expect(deps.removeAgentFile).toHaveBeenCalledWith({ agent_id: 'agent_x', file_id: 'f-key' });
    expect(deps.removeAppKeyRef).toHaveBeenCalledWith('app-1', 'fileIds', 'f-key');
    expect(sent(res).body).toEqual({ id: 'f-key', object: 'file', deleted: true });
  });
});

describe('createAppKeyAuth', () => {
  const owner = { _id: 'prof', role: 'USER' } as unknown as IUser;
  const run = async (validation: Row | null) => {
    const deps = {
      validateAgentApiKey: jest.fn().mockResolvedValue(validation),
      findUser: jest.fn().mockResolvedValue({ ...owner }),
    };
    const req = { headers: { authorization: 'Bearer sk-abc' } } as unknown as AppKeyRequest;
    const res = makeRes();
    const next = jest.fn();
    await createAppKeyAuth(deps)(req, res, next);
    return { req, res, next };
  };

  it('appKeyAuth refuses a per-agent key', async () => {
    const { res, next } = await run({
      userId: 'prof',
      keyId: 'k',
      name: 'site',
      agentId: 'agent_a',
    });
    expect(next).not.toHaveBeenCalled();
    expect(sent(res).status).toBe(401);
    expect(sent(res).body.error.code).toBe('app_key_required');
  });

  it('runs as the owner with the key scope', async () => {
    const { req, next } = await run({
      userId: 'prof',
      keyId: 'app-1',
      name: 'FIN 300 app',
      kind: 'app',
      agentIds: ['agent_x'],
      fileIds: [],
    });
    expect(next).toHaveBeenCalled();
    expect(req.user?.id).toBe('prof');
    expect(req.appKey).toEqual({
      id: 'app-1',
      name: 'FIN 300 app',
      agentIds: ['agent_x'],
      fileIds: [],
    });
  });
});
