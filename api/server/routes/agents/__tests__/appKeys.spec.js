/**
 * The app-key management routes, end to end through the real router, the real key auth and
 * the agent builder's own create/update/delete handlers (via `callHandler`), on a real
 * database. Guards the upstream-coupling risk the design accepts: if a builder handler
 * changes how it answers, these fail. Only file storage is stubbed (the context upload's
 * text extraction and RAG indexing need services a unit run does not have).
 */
const express = require('express');
const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { Permissions, PermissionTypes } = require('librechat-data-provider');

jest.mock('~/server/services/Config', () => ({
  getCachedTools: jest.fn().mockResolvedValue({}),
  getAppConfig: jest.fn().mockResolvedValue({}),
}));
jest.mock('~/server/services/Files/strategies', () => ({ getStrategyFunctions: jest.fn() }));
jest.mock('~/server/services/Files/images/avatar', () => ({ resizeAvatar: jest.fn() }));
jest.mock('sharp', () => jest.fn());
jest.mock('~/server/services/PermissionService', () => ({
  findAccessibleResources: jest.fn().mockResolvedValue([]),
  findPubliclyAccessibleResources: jest.fn().mockResolvedValue([]),
  getResourcePermissionsMap: jest.fn().mockResolvedValue(new Map()),
  grantPermission: jest.fn().mockResolvedValue(undefined),
  hasPublicPermission: jest.fn().mockResolvedValue(false),
}));
jest.mock('~/cache', () => ({
  getLogStores: jest.fn(() => ({ get: jest.fn(), set: jest.fn(), delete: jest.fn() })),
}));
jest.mock('~/models', () => {
  const mongoose = require('mongoose');
  const { createMethods } = require('@librechat/data-schemas');
  const methods = createMethods(mongoose, {
    removeAllPermissions: jest.fn().mockResolvedValue(undefined),
  });
  return {
    ...methods,
    /** Professors' role: may use and create agents. */
    getRoleByName: jest.fn(async () => ({
      permissions: { AGENTS: { USE: true, CREATE: true } },
    })),
  };
});
jest.mock('~/server/middleware', () => ({
  configMiddleware: (req, res, next) => {
    req.config = { endpoints: { agents: { allowedProviders: [] } } };
    next();
  },
}));
/** The dashboard's handlers are tested in packages/api; here they echo what they were given. */
jest.mock('~/server/routes/admin/usage', () => {
  const echo = (name) =>
    jest.fn(async (req, res) =>
      res.status(200).json({
        handler: name,
        user: req.user.id,
        params: req.params,
        query: req.query,
        body: req.body ?? null,
      }),
    );
  return {
    keyHandlers: {
      analytics: echo('analytics'),
      topics: echo('topics'),
      listConversations: echo('listConversations'),
      getTranscript: echo('getTranscript'),
      saveWebsite: echo('saveWebsite'),
    },
    isAgentAdmin: jest.fn(async () => false),
  };
});
jest.mock('~/server/controllers/ModelController', () => ({
  getModelsConfig: jest.fn(async () => ({ openAI: ['gpt-6-luna'] })),
}));
jest.mock('~/server/routes/files/multer', () => ({
  createMulterInstance: async () => {
    const multer = require('multer');
    const { randomUUID } = require('crypto');
    return multer({
      storage: multer.diskStorage({
        destination: require('os').tmpdir(),
        filename: (req, file, cb) => {
          req.file_id = randomUUID();
          cb(null, `app-key-spec-${req.file_id}`);
        },
      }),
    });
  },
}));
/** Stands in for text extraction + RAG: records the document the way the real one does. */
jest.mock('~/server/services/Files/process', () => ({
  filterFile: jest.fn(),
  processAgentFileUpload: jest.fn(async ({ req, res, metadata }) => {
    const db = require('~/models');
    const file = await db.createFile(
      {
        user: req.user.id,
        file_id: metadata.file_id,
        bytes: req.file.size,
        filename: req.file.originalname,
        filepath: 'text',
        type: req.file.mimetype,
        context: 'agents',
        source: 'text',
      },
      true,
    );
    await db.addAgentResourceFile({
      agent_id: metadata.agent_id,
      tool_resource: metadata.tool_resource,
      file_id: metadata.file_id,
      updatingUserId: req.user.id,
    });
    res.status(200).json({ message: 'Agent file uploaded and processed successfully', ...file });
  }),
}));

const db = require('~/models');
const appKeys = require('../appKeys');

let mongoServer;
let app;
let professor;
let key;

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  require('@librechat/data-schemas').createModels(mongoose);
  professor = await mongoose.models.User.create({
    email: 'prof@example.edu',
    name: 'Test Professor',
    username: 'prof',
    provider: 'local',
    role: 'USER',
  });
  key = await db.createAgentApiKey({ userId: professor._id, name: 'Spec app', kind: 'app' });
  app = express();
  app.use(express.json());
  app.use('/v1', appKeys);
  /** Anything the app-key router does not own reaches whatever is mounted after it. */
  app.use((req, res) => res.status(418).json({ fellThrough: true }));
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

const auth = () => ({ Authorization: `Bearer ${key.key}` });

it('creates, reads, updates and deletes an agent and its document through the builder', async () => {
  expect(PermissionTypes.AGENTS).toBe('AGENTS');
  expect(Permissions.CREATE).toBe('CREATE');

  const created = await request(app)
    .post('/v1/agents')
    .set(auth())
    .send({ name: 'Flashcards', model: 'gpt-6-luna', instructions: 'Quiz one card at a time.' })
    .expect(201);
  const agentId = created.body.id;
  expect(agentId).toMatch(/^agent_/);
  expect(created.body).toMatchObject({ object: 'agent', name: 'Flashcards', model: 'gpt-6-luna' });
  const stored = await db.getAgent({ id: agentId });
  expect(stored).toMatchObject({ createdVia: 'dashboard', provider: 'openAI' });
  expect(String(stored.author)).toBe(String(professor._id));
  expect((await db.getAppKey(key.id)).agentIds).toEqual([agentId]);

  await request(app)
    .patch(`/v1/agents/${agentId}`)
    .set(auth())
    .send({ description: 'From the API' })
    .expect(200);
  const updated = await db.getAgent({ id: agentId });
  expect(updated.description).toBe('From the API');
  expect(updated.versions.length).toBe(2);

  const upload = await request(app)
    .post('/v1/files')
    .set(auth())
    .field('agent_id', agentId)
    .attach('file', Buffer.from('The code word is MARIGOLD.'), {
      filename: 'notes.txt',
      contentType: 'text/plain',
    })
    .expect(201);
  expect(upload.body).toMatchObject({ object: 'file', filename: 'notes.txt', agent_id: agentId });
  const fileId = upload.body.id;

  const read = await request(app).get(`/v1/agents/${agentId}`).set(auth()).expect(200);
  expect(read.body.documents.map((doc) => doc.id)).toEqual([fileId]);
  const files = await request(app).get(`/v1/agents/${agentId}/files`).set(auth()).expect(200);
  expect(files.body.data.map((doc) => doc.id)).toEqual([fileId]);

  await request(app).delete(`/v1/files/${fileId}`).set(auth()).expect(200);
  expect((await db.getAgent({ id: agentId })).tool_resources.context.file_ids).toEqual([]);

  await request(app).delete(`/v1/agents/${agentId}`).set(auth()).expect(200);
  expect(await db.getAgent({ id: agentId })).toBeNull();
  expect((await db.getAppKey(key.id)).agentIds).toEqual([]);
});

it('refuses fields the API cannot set, and agents the key did not make', async () => {
  const tools = await request(app)
    .post('/v1/agents')
    .set(auth())
    .send({ name: 'x', model: 'gpt-6-luna', tools: ['web_search'] })
    .expect(400);
  expect(tools.body.error).toMatchObject({ code: 'unsupported_field', param: 'tools' });

  const other = await db.createAgent({
    id: 'agent_builder_made',
    name: 'Built by hand',
    provider: 'openAI',
    model: 'gpt-6-luna',
    author: professor._id,
    createdVia: 'dashboard',
  });
  const missing = await request(app).get(`/v1/agents/${other.id}`).set(auth()).expect(404);
  expect(missing.body.error.code).toBe('agent_not_found');
});

it('takes app and management keys only, and leaves other /v1 paths to the routers after it', async () => {
  const perAgent = await db.createAgentApiKey({
    userId: professor._id,
    name: 'Old site key',
    agentId: 'agent_builder_made',
  });
  const refused = await request(app)
    .get('/v1/agents')
    .set({ Authorization: `Bearer ${perAgent.key}` })
    .expect(401);
  expect(refused.body.error.code).toBe('app_key_required');

  const passed = await request(app).get('/v1/models').set(auth()).expect(418);
  expect(passed.body).toEqual({ fellThrough: true });
});

describe('dashboard management keys', () => {
  let agent;
  let manageKey;
  const manage = () => ({ Authorization: `Bearer ${manageKey.key}` });

  beforeAll(async () => {
    agent = await db.createAgent({
      id: 'agent_dashboard_course',
      name: 'FIN 300 tutor',
      instructions: 'Coach, never answer outright.',
      provider: 'openAI',
      model: 'gpt-6-luna',
      author: professor._id,
      createdVia: 'dashboard',
    });
    manageKey = await db.createAgentApiKey({
      userId: professor._id,
      name: 'Syllabus sync',
      agentId: agent.id,
      kind: 'manage',
    });
  });

  it('changes the prompt and documents of its existing agent, versioned like the builder', async () => {
    const before = (await db.getAgent({ id: agent.id })).versions.length;
    await request(app)
      .patch(`/v1/agents/${agent.id}`)
      .set(manage())
      .send({ instructions: 'Coach with one hint at a time.' })
      .expect(200);
    const after = await db.getAgent({ id: agent.id });
    expect(after.instructions).toBe('Coach with one hint at a time.');
    expect(after.versions.length).toBe(before + 1);

    const upload = await request(app)
      .post('/v1/files')
      .set(manage())
      .field('agent_id', agent.id)
      .attach('file', Buffer.from('Week 3 covers NPV.'), {
        filename: 'week3.txt',
        contentType: 'text/plain',
      })
      .expect(201);
    const listed = await request(app).get(`/v1/agents/${agent.id}`).set(manage()).expect(200);
    expect(listed.body.documents.map((doc) => doc.id)).toEqual([upload.body.id]);
    await request(app).delete(`/v1/files/${upload.body.id}`).set(manage()).expect(200);
    expect((await db.getAgent({ id: agent.id })).tool_resources.context.file_ids).toEqual([]);
  });

  it('never creates, deletes or reaches another agent', async () => {
    const created = await request(app)
      .post('/v1/agents')
      .set(manage())
      .send({ name: 'x', model: 'gpt-6-luna' })
      .expect(403);
    expect(created.body.error.code).toBe('manage_key');
    await request(app).delete(`/v1/agents/${agent.id}`).set(manage()).expect(403);
    expect(await db.getAgent({ id: agent.id })).not.toBeNull();
    await request(app).get('/v1/agents/agent_builder_made').set(manage()).expect(404);
  });

  it("reads the dashboard's analytics, topics and transcripts as its maker, for its agent", async () => {
    const analytics = await request(app)
      .get(`/v1/agents/${agent.id}/analytics?days=7`)
      .set(manage())
      .expect(200);
    expect(analytics.body).toMatchObject({
      handler: 'analytics',
      user: String(professor._id),
      params: { agent_id: agent.id },
      query: { agentId: agent.id, days: '7' },
    });
    const transcript = await request(app)
      .get(`/v1/agents/${agent.id}/conversations/convo-1`)
      .set(manage())
      .expect(200);
    expect(transcript.body.params).toMatchObject({ agent_id: agent.id, conversationId: 'convo-1' });
    const site = await request(app)
      .post(`/v1/agents/${agent.id}/websites`)
      .set(manage())
      .send({ url: 'https://example.edu/fin300' })
      .expect(200);
    expect(site.body).toMatchObject({
      handler: 'saveWebsite',
      body: { url: 'https://example.edu/fin300' },
    });
  });

  it('stops working once its maker no longer manages the agent', async () => {
    const coAdmin = await mongoose.models.User.create({
      email: 'ta@example.edu',
      name: 'Teaching Assistant',
      username: 'ta',
      provider: 'local',
      role: 'USER',
    });
    await mongoose.models.Agent.updateOne(
      { id: agent.id },
      { $set: { coAdmins: [String(coAdmin._id)] } },
    );
    const taKey = await db.createAgentApiKey({
      userId: coAdmin._id,
      name: 'TA script',
      agentId: agent.id,
      kind: 'manage',
    });
    const ta = { Authorization: `Bearer ${taKey.key}` };
    await request(app).get(`/v1/agents/${agent.id}`).set(ta).expect(200);

    await mongoose.models.Agent.updateOne({ id: agent.id }, { $set: { coAdmins: [] } });
    const refused = await request(app).get(`/v1/agents/${agent.id}`).set(ta).expect(401);
    expect(refused.body.error.code).toBe('invalid_api_key');
  });
});
