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

it('takes app keys only, and leaves other /v1 paths to the routers after it', async () => {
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
