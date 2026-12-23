const mockAgents = new Map();
const mockAccess = new Map();
const mockEntries = [];
let mockAdmin = false;

jest.mock('~/server/middleware', () => ({
  requireJwtAuth: (req, res, next) =>
    req.user ? next() : res.status(401).json({ error: 'unauthorized' }),
}));
jest.mock('~/models', () => ({
  getAgent: jest.fn(async ({ id }) => mockAgents.get(id) ?? null),
  findEntriesByResource: jest.fn(async () => mockEntries),
}));
/** Access is a bitmask per user id; the owner holds every bit. */
jest.mock('~/server/services/PermissionService', () => ({
  checkPermission: jest.fn(
    async ({ userId, requiredPermission }) =>
      ((mockAccess.get(userId) ?? 0) & requiredPermission) === requiredPermission,
  ),
}));
jest.mock('~/server/services/AgentAccess', () => ({
  grantAgentAccess: jest.fn(async () => undefined),
  revokeAgentAccess: jest.fn(async () => undefined),
}));
jest.mock('~/server/middleware/roles/capabilities', () => ({
  hasCapability: jest.fn(async () => mockAdmin),
}));

const express = require('express');
const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { PermissionBits, PrincipalType } = require('librechat-data-provider');
const { grantAgentAccess, revokeAgentAccess } = require('~/server/services/AgentAccess');
const agentLinks = require('../agentLinks');

const { AgentLinkShare } = agentLinks;
const newId = () => new mongoose.Types.ObjectId().toHexString();
const AGENT = { id: 'agent_finance300', _id: new mongoose.Types.ObjectId() };
const owner = { id: newId(), role: 'USER' };
const student = { id: newId(), role: 'USER' };
const ALL =
  PermissionBits.VIEW | PermissionBits.EDIT | PermissionBits.DELETE | PermissionBits.SHARE;

let mongoServer;

const app = (user) => {
  const server = express();
  server.use(express.json());
  server.use((req, _res, next) => {
    req.user = user;
    next();
  });
  server.use('/api/agent-links', agentLinks);
  return server;
};

const setLink = (enabled, user = owner) =>
  request(app(user)).put(`/api/agent-links/${AGENT.id}`).send({ enabled });
const join = (user = student) => request(app(user)).post(`/api/agent-links/${AGENT.id}/join`);

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await AgentLinkShare.deleteMany({});
  mockAgents.clear();
  mockAgents.set(AGENT.id, AGENT);
  mockAccess.clear();
  mockAccess.set(owner.id, ALL);
  mockEntries.length = 0;
  mockAdmin = false;
  jest.clearAllMocks();
});

describe('agent link access', () => {
  it('refuses to join while the link is off', async () => {
    const res = await join();
    expect(res.status).toBe(403);
    expect(grantAgentAccess).not.toHaveBeenCalled();
  });

  it('makes a student a Viewer once the owner turns the link on, and counts them', async () => {
    expect((await setLink(true)).body).toEqual({ enabled: true, joinedCount: 0 });

    const res = await join();
    expect(res.body).toEqual({ granted: true });
    expect(grantAgentAccess).toHaveBeenCalledWith({
      userId: student.id,
      agentDbId: AGENT._id,
      role: 'viewer',
    });

    const status = await request(app(owner)).get(`/api/agent-links/${AGENT.id}`);
    expect(status.body).toEqual({ enabled: true, joinedCount: 1 });
  });

  it('leaves someone who can already see the agent as they are', async () => {
    await setLink(true);
    mockAccess.set(student.id, PermissionBits.VIEW | PermissionBits.EDIT);
    expect((await join()).body).toEqual({ granted: false });
    expect(grantAgentAccess).not.toHaveBeenCalled();
  });

  it('on turn-off removes link joiners only, not a student the owner added by name', async () => {
    await setLink(true);
    const byName = { id: newId(), role: 'USER' };
    await join(student);
    await join(byName);
    /** The owner later added `byName` with Share with class, so their entry is the owner's grant. */
    mockEntries.push(
      {
        principalType: PrincipalType.USER,
        principalId: new mongoose.Types.ObjectId(student.id),
        permBits: PermissionBits.VIEW,
        grantedBy: new mongoose.Types.ObjectId(student.id),
      },
      {
        principalType: PrincipalType.USER,
        principalId: new mongoose.Types.ObjectId(byName.id),
        permBits: PermissionBits.VIEW,
        grantedBy: new mongoose.Types.ObjectId(owner.id),
      },
    );

    expect((await setLink(false)).body).toEqual({ enabled: false, joinedCount: 0 });
    expect(revokeAgentAccess).toHaveBeenCalledTimes(1);
    expect(revokeAgentAccess).toHaveBeenCalledWith({ userId: student.id, agentDbId: AGENT._id });
    expect((await join()).status).toBe(403);
  });

  it('undoes a join whose grant lands after the link was turned off', async () => {
    await setLink(true);
    /** The owner turns the link off while this join is writing its grant. */
    grantAgentAccess.mockImplementationOnce(async () => {
      await setLink(false);
    });

    expect((await join()).status).toBe(403);
    expect(revokeAgentAccess).toHaveBeenCalledWith({ userId: student.id, agentDbId: AGENT._id });
  });

  it('lets only the owner or an agents admin turn the link on', async () => {
    expect((await setLink(true, student)).status).toBe(403);
    mockAdmin = true;
    expect((await setLink(true, student)).status).toBe(200);
  });

  it('rejects a missing agent and a non-boolean switch value', async () => {
    expect(
      (await request(app(owner)).put('/api/agent-links/agent_nope').send({ enabled: true })).status,
    ).toBe(404);
    expect((await setLink('yes')).status).toBe(400);
  });
});
