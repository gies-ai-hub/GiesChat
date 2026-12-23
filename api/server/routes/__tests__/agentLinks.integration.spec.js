/**
 * The link flow against the real permission code: real ACL entries, roles, grants and revokes,
 * in an in-memory MongoDB. Only auth and the admin capability check are stubbed.
 */
jest.mock('~/server/services/Config', () => ({
  getCachedTools: jest.fn().mockResolvedValue({}),
}));
jest.mock('~/models', () => {
  const mongoose = require('mongoose');
  const { createMethods } = require('@librechat/data-schemas');
  return createMethods(mongoose);
});
jest.mock('~/server/middleware', () => ({
  requireJwtAuth: (req, res, next) => next(),
}));
jest.mock('~/server/middleware/roles/capabilities', () => ({
  hasCapability: jest.fn(async () => false),
}));

const express = require('express');
const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const {
  AccessRoleIds,
  PermissionBits,
  PrincipalType,
  ResourceType,
} = require('librechat-data-provider');

let mongoServer;
let db;
let checkPermission;
let grantPermission;
let agentLinks;
let agent;
const users = {};

const app = (user) => {
  const server = express();
  server.use(express.json());
  server.use((req, _res, next) => {
    req.user = { id: user._id.toString(), _id: user._id, role: user.role };
    next();
  });
  server.use('/api/agent-links', agentLinks);
  return server;
};

const canView = (user) =>
  checkPermission({
    userId: user._id.toString(),
    role: user.role,
    resourceType: ResourceType.AGENT,
    resourceId: agent._id,
    requiredPermission: PermissionBits.VIEW,
  });
const setLink = (enabled) =>
  request(app(users.owner)).put(`/api/agent-links/${agent.id}`).send({ enabled });
const join = (user) => request(app(user)).post(`/api/agent-links/${agent.id}/join`);

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  const models = require('~/db/models');
  db = require('~/models');
  ({ checkPermission, grantPermission } = require('~/server/services/PermissionService'));
  agentLinks = require('../agentLinks');

  await db.seedDefaultRoles();
  for (const name of ['owner', 'student', 'byName']) {
    users[name] = await models.User.create({
      name,
      email: `${name}@example.edu`,
      provider: 'local',
      role: 'USER',
    });
  }
  agent = await models.Agent.create({
    id: 'agent_finance300',
    name: 'Finance 300 Tutor',
    provider: 'openAI',
    model: 'gpt-5.4-mini',
    author: users.owner._id,
  });
  await grantPermission({
    principalType: PrincipalType.USER,
    principalId: users.owner._id,
    resourceType: ResourceType.AGENT,
    resourceId: agent._id,
    accessRoleId: AccessRoleIds.AGENT_OWNER,
    grantedBy: users.owner._id,
  });
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

it('opens the agent to link holders while on, and closes it to them when turned off', async () => {
  expect(await canView(users.student)).toBe(false);
  expect((await join(users.student)).status).toBe(403);

  expect((await setLink(true)).body).toEqual({ enabled: true, joinedCount: 0 });
  expect((await join(users.student)).body).toEqual({ granted: true });
  expect(await canView(users.student)).toBe(true);

  /** byName joins, then the owner also adds them by name, which replaces their entry. */
  await join(users.byName);
  await grantPermission({
    principalType: PrincipalType.USER,
    principalId: users.byName._id,
    resourceType: ResourceType.AGENT,
    resourceId: agent._id,
    accessRoleId: AccessRoleIds.AGENT_VIEWER,
    grantedBy: users.owner._id,
  });
  const status = await request(app(users.owner)).get(`/api/agent-links/${agent.id}`);
  expect(status.body).toEqual({ enabled: true, joinedCount: 2 });

  expect((await setLink(false)).body).toEqual({ enabled: false, joinedCount: 0 });
  expect(await canView(users.student)).toBe(false);
  expect(await canView(users.byName)).toBe(true);
  expect(await canView(users.owner)).toBe(true);
  expect((await join(users.student)).status).toBe(403);
});

it('never lets a link joiner change the switch', async () => {
  await setLink(true);
  await join(users.student);
  const res = await request(app(users.student))
    .put(`/api/agent-links/${agent.id}`)
    .send({ enabled: false });
  expect(res.status).toBe(403);
});
