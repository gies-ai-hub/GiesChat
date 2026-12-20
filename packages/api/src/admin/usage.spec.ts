import { Types } from 'mongoose';
import { ResourceType, PermissionBits } from 'librechat-data-provider';
import type { IUser, IAgent, IGroup, IMongoFile } from '@librechat/data-schemas';
import type { WebsitePage, AdminDraftUpdatePreview } from 'librechat-data-provider';
import type { Response } from 'express';
import type {
  AdminUsageDeps,
  AgentUsageRow,
  AgentUsageScope,
  StudentUsageRow,
  StudentUsageScope,
  AgentAnalyticsRaw,
} from './usage';
import type { ServerRequest } from '~/types/http';
import { createAdminUsageHandlers, parseEmbedSettings } from './usage';
import { WebsiteError } from '~/sites/crawl';

jest.mock('@librechat/data-schemas', () => ({
  ...jest.requireActual('@librechat/data-schemas'),
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const NOW = new Date('2026-07-28T12:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;

const callerId = new Types.ObjectId();
const otherAuthorId = new Types.ObjectId();

const bobId = new Types.ObjectId();
const anaId = new Types.ObjectId();
const zedId = new Types.ObjectId();
const groupId = new Types.ObjectId();

/* ------------------------------------------------------------------ *
 * Fixtures
 * ------------------------------------------------------------------ */

function mockAgent(overrides: Partial<IAgent> = {}): IAgent {
  return {
    _id: new Types.ObjectId(),
    id: 'agent_test',
    name: 'Test Agent',
    author: otherAuthorId,
    provider: 'anthropic',
    model: 'claude',
    category: 'general',
    /** The dashboard lists only its own builds, so fixtures are dashboard-built by
     *  default and the scoping tests keep exercising authorship rather than origin. */
    createdVia: 'dashboard',
    ...overrides,
  } as IAgent;
}

function mockUser(overrides: Partial<IUser> = {}): IUser {
  return {
    _id: new Types.ObjectId(),
    name: 'Test Student',
    email: 'student@illinois.edu',
    role: 'USER',
    provider: 'openid',
    ...overrides,
  } as IUser;
}

function mockGroup(overrides: Partial<IGroup> = {}): IGroup {
  return {
    _id: groupId,
    name: 'BADM 350 Section A',
    source: 'local',
    memberIds: [bobId.toString(), anaId.toString()],
    ...overrides,
  } as IGroup;
}

/** One conversation's worth of activity — the raw material both fake aggregators reduce. */
interface ConversationFixture {
  conversationId: string;
  agentId: string;
  userId: string;
  messageCount: number;
  lastActivity: Date;
}

function convo(
  agentId: string,
  userId: Types.ObjectId,
  messageCount: number,
  lastActivity: string,
  conversationId = new Types.ObjectId().toString(),
): ConversationFixture {
  return {
    conversationId,
    agentId,
    userId: userId.toString(),
    messageCount,
    lastActivity: new Date(lastActivity),
  };
}

/* ------------------------------------------------------------------ *
 * A real (tiny) filter evaluator.
 *
 * The fake `findAgents` / `findUsers` deps below run this against fixture
 * documents instead of returning a canned list, so a handler that hands the
 * data layer an unscoped or attacker-shaped filter genuinely leaks rows (or
 * throws) rather than silently passing. Only `$or` and `$in` are supported —
 * anything else is treated as an operator injection and blows up loudly.
 * ------------------------------------------------------------------ */

type FieldReader<T> = (doc: T, key: string) => string | string[] | undefined;

function fieldMatches(actual: string | string[] | undefined, expected: string): boolean {
  return Array.isArray(actual) ? actual.includes(expected) : actual === expected;
}

function assertPlainStringLike(key: string, value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number' || value instanceof Types.ObjectId) {
    return String(value);
  }
  throw new Error(
    `Operator/object value reached the database layer for "${key}": ${JSON.stringify(value)}`,
  );
}

function matchesFilter<T>(read: FieldReader<T>, doc: T, filter: unknown): boolean {
  if (filter == null || typeof filter !== 'object') {
    throw new Error(`Filter must be an object, received: ${JSON.stringify(filter)}`);
  }

  const entries = Object.entries(filter as Record<string, unknown>);

  return entries.every(([key, condition]) => {
    if (key === '$or') {
      if (!Array.isArray(condition)) {
        throw new Error('$or must be an array');
      }
      return condition.some((branch) => matchesFilter(read, doc, branch));
    }

    if (key === '$and') {
      if (!Array.isArray(condition)) {
        throw new Error('$and must be an array');
      }
      return condition.every((branch) => matchesFilter(read, doc, branch));
    }

    if (key.startsWith('$')) {
      throw new Error(`Unsupported top-level operator in filter: ${key}`);
    }

    const actual = read(doc, key);

    if (
      condition !== null &&
      typeof condition === 'object' &&
      !(condition instanceof Types.ObjectId)
    ) {
      const ops = Object.keys(condition as Record<string, unknown>);
      if (ops.length === 1 && ops[0] === '$exists') {
        const shouldExist = Boolean((condition as { $exists: unknown }).$exists);
        return (actual !== undefined) === shouldExist;
      }
      if (ops.length !== 1 || ops[0] !== '$in') {
        throw new Error(
          `Unsupported query operator reached the database layer for "${key}": ${JSON.stringify(condition)}`,
        );
      }
      const values = (condition as { $in: unknown }).$in;
      if (!Array.isArray(values)) {
        throw new Error(`$in for "${key}" must be an array`);
      }
      return values.some((value) => fieldMatches(actual, assertPlainStringLike(key, value)));
    }

    return fieldMatches(actual, assertPlainStringLike(key, condition));
  });
}

const readAgentField: FieldReader<IAgent> = (doc, key) => {
  if (key === '_id') {
    return String(doc._id);
  }
  if (key === 'id') {
    return doc.id;
  }
  if (key === 'name') {
    return doc.name;
  }
  if (key === 'author') {
    return String(doc.author);
  }
  if (key === 'createdVia') {
    return doc.createdVia;
  }
  if (key === 'collaborators') {
    return doc.collaborators;
  }
  if (key === 'coAdmins') {
    return doc.coAdmins;
  }
  if (key === 'coOwners') {
    return doc.coOwners;
  }
  if (key === 'draftOf') {
    return doc.draftOf;
  }
  throw new Error(`Unknown agent field used in filter: ${key}`);
};

const readUserField: FieldReader<IUser> = (doc, key) => {
  if (key === '_id') {
    return String(doc._id);
  }
  if (key === 'name') {
    return doc.name;
  }
  if (key === 'email') {
    return doc.email;
  }
  if (key === 'idOnTheSource') {
    return doc.idOnTheSource;
  }
  throw new Error(`Unknown user field used in filter: ${key}`);
};

/* ------------------------------------------------------------------ *
 * Fake aggregations — real reductions over ConversationFixture[].
 *
 * Like Mongo's `$group`, they emit rows ONLY for entities with matching
 * activity. Zero-filling agents and non-participating students is therefore
 * the handler's job, which is exactly what the product needs.
 * ------------------------------------------------------------------ */

function withinScope(row: ConversationFixture, userIds: string[] | null, since: Date): boolean {
  if (Number.isNaN(since.getTime())) {
    throw new Error('NaN date reached the aggregation — `days` parsing is broken');
  }
  if (row.lastActivity < since) {
    return false;
  }
  if (userIds === null) {
    return true;
  }
  for (const id of userIds) {
    if (typeof id !== 'string') {
      throw new Error(`Non-string user id reached the aggregation: ${JSON.stringify(id)}`);
    }
  }
  return userIds.includes(row.userId);
}

function fakeAggregateAgentUsage(
  conversations: ConversationFixture[],
): (scope: AgentUsageScope) => Promise<AgentUsageRow[]> {
  return async ({ agentIds, userIds, since }) => {
    for (const id of agentIds) {
      if (typeof id !== 'string') {
        throw new Error(`Non-string agent id reached the aggregation: ${JSON.stringify(id)}`);
      }
    }

    const buckets = new Map<string, { convos: ConversationFixture[]; users: Set<string> }>();

    for (const row of conversations) {
      if (!agentIds.includes(row.agentId) || !withinScope(row, userIds, since)) {
        continue;
      }
      const bucket = buckets.get(row.agentId) ?? { convos: [], users: new Set<string>() };
      bucket.convos.push(row);
      bucket.users.add(row.userId);
      buckets.set(row.agentId, bucket);
    }

    return Array.from(buckets.entries()).map(([agentId, bucket]) => ({
      agentId,
      conversationCount: bucket.convos.length,
      userCount: bucket.users.size,
      messageCount: bucket.convos.reduce((sum, c) => sum + c.messageCount, 0),
      lastActivity: bucket.convos.reduce<Date | null>(
        (latest, c) => (latest === null || c.lastActivity > latest ? c.lastActivity : latest),
        null,
      ),
    }));
  };
}

function fakeAggregateStudentUsage(
  conversations: ConversationFixture[],
): (scope: StudentUsageScope) => Promise<StudentUsageRow[]> {
  return async ({ agentId, userIds, since }) => {
    if (typeof agentId !== 'string') {
      throw new Error(`Non-string agent id reached the aggregation: ${JSON.stringify(agentId)}`);
    }

    const buckets = new Map<string, ConversationFixture[]>();

    for (const row of conversations) {
      if (row.agentId !== agentId || !withinScope(row, userIds, since)) {
        continue;
      }
      buckets.set(row.userId, [...(buckets.get(row.userId) ?? []), row]);
    }

    return Array.from(buckets.entries()).map(([userId, rows]) => ({
      userId,
      conversationCount: rows.length,
      messageCount: rows.reduce((sum, c) => sum + c.messageCount, 0),
      lastActivity: rows.reduce<Date | null>(
        (latest, c) => (latest === null || c.lastActivity > latest ? c.lastActivity : latest),
        null,
      ),
    }));
  };
}

/* ------------------------------------------------------------------ *
 * Test harness
 * ------------------------------------------------------------------ */

interface WorldFixture {
  agents: IAgent[];
  users: IUser[];
  groups: IGroup[];
  conversations: ConversationFixture[];
  /** Agent `_id`s the caller holds an EDIT ACL grant on. */
  editableAgentObjectIds: Types.ObjectId[];
  /** Agent `_id`s the caller holds a DELETE ACL grant on. Defaults to none. */
  deletableAgentObjectIds: Types.ObjectId[];
}

interface TestDeps extends AdminUsageDeps {
  findAgents: jest.Mock;
  findAccessibleResources: jest.Mock;
  findGroupById: jest.Mock;
  findUsers: jest.Mock;
  aggregateAgentUsage: jest.Mock;
  aggregateStudentUsage: jest.Mock;
  aggregateAgentAnalytics: jest.Mock;
  sampleStudentMessages: jest.Mock;
  resolveTopicsModel: jest.Mock;
  resolveModelTestEndpoints: jest.Mock;
  searchDocuments: jest.Mock;
  askTestModel: jest.Mock;
  updateUser: jest.Mock;
  saveWeeklyDigestSettings: jest.Mock;
  setAgentEmbed: jest.Mock;
  getAgent: jest.Mock;
  setAgentMeta: jest.Mock;
  createAgent: jest.Mock;
  createAgentId: jest.Mock;
  grantAgentAccess: jest.Mock;
  updateAgent: jest.Mock;
  getFiles: jest.Mock;
  copyDocuments: jest.Mock;
  sendCollaboratorInvite: jest.Mock;
  revokeAgentAccess: jest.Mock;
  sendRoleChange: jest.Mock;
  releaseAppKeyAgent: jest.Mock;
  isAgentAdmin: jest.Mock;
}

/** The shape the analytics pipeline returns when nothing happened in the window. */
const EMPTY_ANALYTICS_RAW: AgentAnalyticsRaw = {
  conversationCount: 0,
  activeStudents: 0,
  returningStudents: 0,
  assistantMessageCount: 0,
  erroredMessageCount: 0,
  turnDistribution: [],
  studentDistribution: [],
  daily: [],
};

type DepOverrides = Partial<Record<keyof AdminUsageDeps, jest.Mock>>;

function createDeps(world: Partial<WorldFixture> = {}, overrides: DepOverrides = {}): TestDeps {
  const agents = world.agents ?? [];
  const users = world.users ?? [];
  const groups = world.groups ?? [];
  const conversations = world.conversations ?? [];
  const editable = world.editableAgentObjectIds ?? [];
  const deletable = world.deletableAgentObjectIds ?? [];

  const deps: TestDeps = {
    findAgents: jest.fn(async (filter: unknown) =>
      agents.filter((agent) => matchesFilter(readAgentField, agent, filter)),
    ),
    /** Honours the permission bit — EDIT scopes the list, DELETE decides `canDelete`. */
    findAccessibleResources: jest.fn(
      async ({ requiredPermissions }: { requiredPermissions: number }) =>
        requiredPermissions === PermissionBits.DELETE ? deletable : editable,
    ),
    findGroupById: jest.fn(async (id: unknown) => {
      if (typeof id !== 'string') {
        throw new Error(`Non-string groupId reached the database layer: ${JSON.stringify(id)}`);
      }
      return groups.find((group) => String(group._id) === id) ?? null;
    }),
    findUsers: jest.fn(async (filter: unknown) =>
      users.filter((user) => matchesFilter(readUserField, user, filter)),
    ),
    aggregateAgentUsage: jest.fn(fakeAggregateAgentUsage(conversations)),
    aggregateStudentUsage: jest.fn(fakeAggregateStudentUsage(conversations)),
    aggregateAgentAnalytics: jest.fn(async () => EMPTY_ANALYTICS_RAW),
    sampleStudentMessages: jest.fn(async () => []),
    resolveTopicsModel: jest.fn(async () => null),
    resolveModelTestEndpoints: jest.fn(async () => [
      {
        provider: 'Azure OpenAI',
        baseURL: 'https://models.test/v1',
        apiKey: 'k',
        models: ['gpt-6-sol', 'gpt-6-luna', 'gpt-5.6-terra'],
      },
      {
        provider: 'anthropic',
        baseURL: 'https://claude.test',
        apiKey: 'k',
        models: ['claude-sonnet-5-5'],
        format: 'anthropic',
      },
      {
        provider: 'GiesChat Course Agent',
        baseURL: 'https://tinker.test/v1',
        apiKey: 'k',
        models: ['tinker://gies'],
      },
    ]),
    searchDocuments: jest.fn(async () => 'File: syllabus.pdf\nContent: Late work loses 10% a day.'),
    askTestModel: jest.fn(async ({ model }: { model: string }) => ({
      model,
      text: `answer from ${model}`,
      ms: 5,
    })),
    updateUser: jest.fn(async () => null),
    saveWeeklyDigestSettings: jest.fn(async () => undefined),
    setAgentEmbed: jest.fn(async () => null),
    getAgent: jest.fn(
      async (filter: unknown) =>
        agents.find((agent) => matchesFilter(readAgentField, agent, filter)) ?? null,
    ),
    setAgentMeta: jest.fn(async (agentId: string, meta: Record<string, unknown>) => {
      const agent = agents.find((candidate) => candidate.id === agentId);
      if (!agent) {
        return null;
      }
      Object.assign(agent, meta);
      return agent;
    }),
    createAgent: jest.fn(async (data: Partial<IAgent>) => {
      const created = mockAgent({ ...data, _id: new Types.ObjectId() } as Partial<IAgent>);
      agents.push(created);
      return created;
    }),
    createAgentId: jest.fn(() => 'agent_new_draft'),
    grantAgentAccess: jest.fn(async () => undefined),
    updateAgent: jest.fn(async (filter: { id: string }, data: Partial<IAgent>) => {
      const agent = agents.find((candidate) => candidate.id === filter.id);
      if (!agent) {
        return null;
      }
      Object.assign(agent, data);
      agent.versions = [...(agent.versions ?? []), {}] as IAgent['versions'];
      return agent;
    }),
    getFiles: jest.fn(async () => []),
    copyDocuments: jest.fn(
      async ({ files }: { files: { file_id: string }[] }) =>
        new Map(files.map((file) => [file.file_id, `${file.file_id}_copy`])),
    ),
    sendCollaboratorInvite: jest.fn(async () => undefined),
    revokeAgentAccess: jest.fn(async () => undefined),
    sendRoleChange: jest.fn(async () => undefined),
    releaseAppKeyAgent: jest.fn(async () => undefined),
    crawlWebsite: jest.fn(async (url: string) => ({ url, pages: [], skipped: [] })),
    cleanWebsitePages: jest.fn(async (pages: WebsitePage[]) => pages),
    replaceWebsiteCopy: jest.fn(
      async ({ crawl }: { crawl: { url: string } }) =>
        ({
          file_id: 'site_copy',
          metadata: { sourceUrl: crawl.url, pages: 1, checkedAt: NOW },
        }) as IMongoFile,
    ),
    isAgentAdmin: jest.fn(async () => false),
    ...overrides,
  };

  return deps;
}

function createReqRes(
  overrides: {
    params?: ServerRequest['params'];
    query?: ServerRequest['query'];
    body?: ServerRequest['body'];
    user?: IUser | undefined;
  } = {},
) {
  const req = {
    params: overrides.params ?? {},
    query: overrides.query ?? {},
    body: overrides.body ?? {},
    user: 'user' in overrides ? overrides.user : mockUser({ _id: callerId, role: 'ADMIN' }),
  } as ServerRequest;

  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const partial: Pick<Response, 'status' | 'json'> = { status, json };
  const res = partial as Response;

  return { req, res, status, json };
}

interface AgentUsageResponseItem {
  agent_id: string;
  name: string;
  conversationCount: number;
  userCount: number;
  messageCount: number;
  lastActivity: string | null;
  canDelete: boolean;
  version: number;
  isAuthor: boolean;
  isCoAdmin: boolean;
  isCollaborator: boolean;
  draftCount: number;
}

interface StudentUsageResponseItem {
  userId: string;
  name: string;
  email: string;
  conversationCount: number;
  messageCount: number;
  lastActivity: string | null;
}

function agentBody(json: jest.Mock): { agents: AgentUsageResponseItem[] } {
  return json.mock.calls[0][0] as { agents: AgentUsageResponseItem[] };
}

function studentBody(json: jest.Mock): { agent_id: string; students: StudentUsageResponseItem[] } {
  return json.mock.calls[0][0] as { agent_id: string; students: StudentUsageResponseItem[] };
}

interface AnalyticsResponseBody {
  activeStudents: number;
  enrolledStudents: number;
  conversationCount: number;
  medianTurns: number;
  returnRate: number;
  dailyActivity: { date: string; conversationCount: number }[];
  reachBuckets: { label: string; count: number }[];
  depthBuckets: { label: string; count: number }[];
  oneTurnShare: number;
  errorRate: number;
}

function analyticsBody(json: jest.Mock): AnalyticsResponseBody {
  return json.mock.calls[0][0] as AnalyticsResponseBody;
}

function errorBody(json: jest.Mock): { error?: string; stack?: string; message?: string } {
  return json.mock.calls[0][0] as { error?: string; stack?: string; message?: string };
}

/* ------------------------------------------------------------------ *
 * Shared world: 4 agents, 3 students, 1 group
 * ------------------------------------------------------------------ */

const alpha = mockAgent({ id: 'agent_alpha', name: 'Alpha', author: callerId });
const beta = mockAgent({ id: 'agent_beta', name: 'Beta', author: otherAuthorId });
const gamma = mockAgent({ id: 'agent_gamma', name: 'Gamma', author: otherAuthorId });
const delta = mockAgent({ id: 'agent_delta', name: 'Delta', author: callerId });

const bob = mockUser({ _id: bobId, name: 'Bob Member', email: 'bob@illinois.edu' });
const ana = mockUser({ _id: anaId, name: 'Ana Member', email: 'ana@illinois.edu' });
const zed = mockUser({ _id: zedId, name: 'Zed Outsider', email: 'zed@illinois.edu' });

function baseWorld(overrides: Partial<WorldFixture> = {}): WorldFixture {
  return {
    agents: [alpha, beta, gamma, delta],
    users: [bob, ana, zed],
    groups: [mockGroup()],
    conversations: [],
    /** caller can EDIT `beta` via ACL; authors `alpha` and `delta`; `gamma` is off-limits. */
    editableAgentObjectIds: [beta._id as Types.ObjectId],
    /** No DELETE grants by default — EDIT scope must not imply deletability. */
    deletableAgentObjectIds: [],
    ...overrides,
  };
}

describe('createAdminUsageHandlers', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  /* ================================================================ *
   * listAgentUsage
   * ================================================================ */

  describe('Admin view (manage:agents)', () => {
    const owner = mockUser({ _id: otherAuthorId, name: 'Dana Owner', email: 'dana@illinois.edu' });
    const adminWorld = (overrides: Partial<WorldFixture> = {}) =>
      baseWorld({ users: [bob, ana, zed, owner], ...overrides });
    const asAdmin = (deps: TestDeps) => deps.isAgentAdmin.mockResolvedValue(true);

    it('lists every owner’s dashboard agents with their owner, acting as author on each', async () => {
      const deps = createDeps(adminWorld());
      asAdmin(deps);
      const { req, res, status, json } = createReqRes({ query: { view: 'admin' } });

      await createAdminUsageHandlers(deps).listAgentUsage(req, res);

      expect(status).toHaveBeenCalledWith(200);
      const rows = agentBody(json).agents as (AgentUsageResponseItem & {
        owner: { name: string } | null;
      })[];
      expect(rows.map((row) => row.agent_id).sort()).toEqual([
        'agent_alpha',
        'agent_beta',
        'agent_delta',
        'agent_gamma',
      ]);
      const gammaRow = rows.find((row) => row.agent_id === 'agent_gamma');
      expect(gammaRow).toMatchObject({
        owner: { name: 'Dana Owner' },
        isAuthor: true,
        isCoAdmin: false,
        isCollaborator: false,
        canDelete: true,
      });
    });

    it('answers 403 to ?view=admin without manage:agents, before reading any agent', async () => {
      const deps = createDeps(adminWorld());
      const { req, res, status } = createReqRes({ query: { view: 'admin' } });

      await createAdminUsageHandlers(deps).listAgentUsage(req, res);

      expect(status).toHaveBeenCalledWith(403);
      expect(deps.findAgents).not.toHaveBeenCalled();
    });

    describe('openAgentChat', () => {
      const open = (deps: TestDeps, agentId: string) => {
        const ctx = createReqRes({ params: { agent_id: agentId } });
        return createAdminUsageHandlers(deps)
          .openAgentChat(ctx.req, ctx.res)
          .then(() => ctx);
      };

      it('grants an admin viewer access to an agent they cannot see in chat', async () => {
        const deps = createDeps(adminWorld());
        asAdmin(deps);

        const { status, json } = await open(deps, 'agent_gamma');

        expect(status).toHaveBeenCalledWith(200);
        expect(json).toHaveBeenCalledWith({ granted: true });
        expect(deps.grantAgentAccess).toHaveBeenCalledWith({
          userId: callerId.toString(),
          agentDbId: gamma._id,
          role: 'viewer',
        });
      });

      it('leaves an existing grant alone, so a higher role is never demoted', async () => {
        const deps = createDeps(
          adminWorld({ editableAgentObjectIds: [gamma._id as Types.ObjectId] }),
        );
        asAdmin(deps);

        const { json } = await open(deps, 'agent_gamma');

        expect(json).toHaveBeenCalledWith({ granted: false });
        expect(deps.grantAgentAccess).not.toHaveBeenCalled();
      });

      it('answers 403 to anyone without manage:agents and grants nothing', async () => {
        const deps = createDeps(adminWorld());

        const { status } = await open(deps, 'agent_alpha');

        expect(status).toHaveBeenCalledWith(403);
        expect(deps.grantAgentAccess).not.toHaveBeenCalled();
      });

      it('answers 404 for an unknown agent', async () => {
        const deps = createDeps(adminWorld());
        asAdmin(deps);

        const { status } = await open(deps, 'agent_missing');

        expect(status).toHaveBeenCalledWith(404);
        expect(deps.grantAgentAccess).not.toHaveBeenCalled();
      });
    });

    it('leaves My agents unchanged for an admin: own scope, no owner, no capability check', async () => {
      const deps = createDeps(adminWorld());
      asAdmin(deps);
      const { req, res, json } = createReqRes();

      await createAdminUsageHandlers(deps).listAgentUsage(req, res);

      const rows = agentBody(json).agents as (AgentUsageResponseItem & { owner: unknown })[];
      expect(rows.map((row) => row.agent_id)).not.toContain('agent_gamma');
      expect(rows.every((row) => row.owner === null)).toBe(true);
      expect(deps.isAgentAdmin).not.toHaveBeenCalled();
    });

    it('opens the student drill-down of any agent to an admin only', async () => {
      const deps = createDeps(adminWorld());
      const professor = createReqRes({ params: { agent_id: 'agent_gamma' } });
      await createAdminUsageHandlers(deps).listAgentStudentUsage(professor.req, professor.res);
      expect(professor.status).toHaveBeenCalledWith(403);

      asAdmin(deps);
      const admin = createReqRes({ params: { agent_id: 'agent_gamma' } });
      await createAdminUsageHandlers(deps).listAgentStudentUsage(admin.req, admin.res);
      expect(admin.status).toHaveBeenCalledWith(200);
    });

    it('covers every owner’s agents in the analytics', async () => {
      const deps = createDeps(adminWorld());
      asAdmin(deps);
      const { req, res, status } = createReqRes({ query: { view: 'admin' } });

      await createAdminUsageHandlers(deps).listAgentAnalytics(req, res);

      expect(status).toHaveBeenCalledWith(200);
      const [{ agentIds }] = deps.aggregateAgentAnalytics.mock.calls[0] as [{ agentIds: string[] }];
      expect(agentIds).toEqual(expect.arrayContaining(['agent_gamma']));
    });

    it('narrows analytics and topics to one agent with ?agentId=', async () => {
      const deps = createDeps(adminWorld());
      asAdmin(deps);
      const query = { view: 'admin', agentId: 'agent_gamma' };
      const analytics = createReqRes({ query });
      await createAdminUsageHandlers(deps).listAgentAnalytics(analytics.req, analytics.res);
      const [{ agentIds }] = deps.aggregateAgentAnalytics.mock.calls[0] as [{ agentIds: string[] }];
      expect(agentIds).toEqual(['agent_gamma']);

      deps.findAgents.mockClear();
      const topics = createReqRes({ query });
      await createAdminUsageHandlers(deps).listAgentTopics(topics.req, topics.res);
      expect(deps.findAgents).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'agent_gamma' }),
        expect.anything(),
      );
    });

    it('lets an admin set people on someone else’s agent, never giving its author a role', async () => {
      const gammaOwned = mockAgent({ id: 'agent_gamma', name: 'Gamma', author: otherAuthorId });
      const deps = createDeps({ ...adminWorld(), agents: [gammaOwned] });
      asAdmin(deps);
      const { req, res, status } = createReqRes({
        params: { agent_id: 'agent_gamma' },
        body: {
          userIds: [String(bobId), String(otherAuthorId)],
          emails: ['dana@illinois.edu'],
        },
      });

      await createAdminUsageHandlers(deps).updateAgentCollaborators(req, res);

      expect(status).toHaveBeenCalledWith(200);
      expect(deps.setAgentMeta).toHaveBeenCalledWith(
        'agent_gamma',
        expect.objectContaining({ collaborators: [String(bobId)], pendingCollaborators: [] }),
      );
    });
  });

  describe('listAgentUsage', () => {
    it('reports the transcript switch per row, null while off', async () => {
      const since = new Date('2027-01-10T09:00:00.000Z');
      const deps = createDeps({
        agents: [
          mockAgent({ id: 'agent_on', author: callerId, transcripts: { enabled: true, since } }),
          mockAgent({ id: 'agent_off', author: callerId }),
        ],
      });
      const { req, res, json } = createReqRes();

      await createAdminUsageHandlers(deps).listAgentUsage(req, res);

      const rows = new Map(agentBody(json).agents.map((a) => [a.agent_id, a.transcripts]));
      expect(rows.get('agent_on')).toEqual({ enabled: true, since: since.toISOString() });
      expect(rows.get('agent_off')).toBeNull();
    });

    describe('security — agent scoping', () => {
      it('returns only agents the caller authored or holds EDIT ACL on', async () => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes();

        await handlers.listAgentUsage(req, res);

        expect(status).toHaveBeenCalledWith(200);
        const ids = agentBody(json).agents.map((a) => a.agent_id);
        expect(ids).toHaveLength(3);
        expect(ids).toEqual(expect.arrayContaining(['agent_alpha', 'agent_beta', 'agent_delta']));
      });

      it('never exposes an agent the caller neither authored nor can edit', async () => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes();

        await handlers.listAgentUsage(req, res);

        const ids = agentBody(json).agents.map((a) => a.agent_id);
        expect(ids).not.toContain('agent_gamma');
      });

      it('does not aggregate usage for agents outside the caller scope', async () => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res } = createReqRes();

        await handlers.listAgentUsage(req, res);

        const scope = deps.aggregateAgentUsage.mock.calls[0][0] as AgentUsageScope;
        expect(scope.agentIds).not.toContain('agent_gamma');
        expect(scope.agentIds.sort()).toEqual(['agent_alpha', 'agent_beta', 'agent_delta']);
      });

      it('requests EDIT permission (not VIEW) on agent resources for the calling user', async () => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res } = createReqRes();

        await handlers.listAgentUsage(req, res);

        expect(deps.findAccessibleResources).toHaveBeenCalledWith(
          expect.objectContaining({
            userId: callerId.toString(),
            resourceType: ResourceType.AGENT,
            requiredPermissions: PermissionBits.EDIT,
          }),
        );
      });

      /**
       * DELETE is a distinct bit from the EDIT that scopes the list. Reporting it per row is
       * what stops the dashboard rendering a delete control that comes back 403.
       */
      describe('canDelete', () => {
        it('is true for an agent the caller authored', async () => {
          const deps = createDeps(baseWorld());
          const handlers = createAdminUsageHandlers(deps);
          const { req, res, json } = createReqRes();

          await handlers.listAgentUsage(req, res);

          const byId = new Map(agentBody(json).agents.map((a) => [a.agent_id, a.canDelete]));
          expect(byId.get('agent_alpha')).toBe(true);
          expect(byId.get('agent_delta')).toBe(true);
        });

        it('is false for an agent reachable only through an EDIT grant', async () => {
          const deps = createDeps(baseWorld());
          const handlers = createAdminUsageHandlers(deps);
          const { req, res, json } = createReqRes();

          await handlers.listAgentUsage(req, res);

          const beta_ = agentBody(json).agents.find((a) => a.agent_id === 'agent_beta');
          expect(beta_?.canDelete).toBe(false);
        });

        it('is true for an agent the caller holds a DELETE grant on', async () => {
          const deps = createDeps(
            baseWorld({ deletableAgentObjectIds: [beta._id as Types.ObjectId] }),
          );
          const handlers = createAdminUsageHandlers(deps);
          const { req, res, json } = createReqRes();

          await handlers.listAgentUsage(req, res);

          const beta_ = agentBody(json).agents.find((a) => a.agent_id === 'agent_beta');
          expect(beta_?.canDelete).toBe(true);
        });

        it('requests the DELETE bit separately from the EDIT scoping call', async () => {
          const deps = createDeps(baseWorld());
          const handlers = createAdminUsageHandlers(deps);
          const { req, res } = createReqRes();

          await handlers.listAgentUsage(req, res);

          expect(deps.findAccessibleResources).toHaveBeenCalledWith(
            expect.objectContaining({
              userId: callerId.toString(),
              resourceType: ResourceType.AGENT,
              requiredPermissions: PermissionBits.DELETE,
            }),
          );
        });

        it('never grants delete on an agent outside the caller scope', async () => {
          const deps = createDeps(
            baseWorld({ deletableAgentObjectIds: [gamma._id as Types.ObjectId] }),
          );
          const handlers = createAdminUsageHandlers(deps);
          const { req, res, json } = createReqRes();

          await handlers.listAgentUsage(req, res);

          const ids = agentBody(json).agents.map((a) => a.agent_id);
          expect(ids).not.toContain('agent_gamma');
        });
      });

      it('returns an empty list when the caller authors nothing and has no grants', async () => {
        const deps = createDeps(
          baseWorld({
            agents: [gamma],
            editableAgentObjectIds: [],
          }),
        );
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes();

        await handlers.listAgentUsage(req, res);

        expect(status).toHaveBeenCalledWith(200);
        expect(agentBody(json).agents).toEqual([]);
      });

      it('rejects an unauthenticated caller without touching any data dependency', async () => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status } = createReqRes({ user: undefined });

        await handlers.listAgentUsage(req, res);

        expect(status).toHaveBeenCalledWith(401);
        expect(deps.findAccessibleResources).not.toHaveBeenCalled();
        expect(deps.findAgents).not.toHaveBeenCalled();
        expect(deps.aggregateAgentUsage).not.toHaveBeenCalled();
      });
    });

    /**
     * The dashboard lists only what was built there. This is a presentation filter,
     * not a permission — authorship still bounds what is reachable at all.
     */
    describe('createdVia filter', () => {
      it('excludes an agent the caller authored but did not build in the dashboard', async () => {
        const deps = createDeps(
          baseWorld({
            agents: [
              mockAgent({
                id: 'agent_elsewhere',
                name: 'Built In The Marketplace',
                author: callerId,
                createdVia: undefined,
              }),
              mockAgent({ id: 'agent_built', name: 'Built Here', author: callerId }),
            ],
          }),
        );
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes();

        await handlers.listAgentUsage(req, res);

        const ids = agentBody(json).agents.map((a) => a.agent_id);
        expect(ids).toEqual(['agent_built']);
      });

      it('returns nothing when every agent the caller authored was built elsewhere', async () => {
        const deps = createDeps(
          baseWorld({
            agents: [
              mockAgent({ id: 'agent_a', name: 'A', author: callerId, createdVia: undefined }),
              mockAgent({ id: 'agent_b', name: 'B', author: callerId, createdVia: undefined }),
            ],
          }),
        );
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes();

        await handlers.listAgentUsage(req, res);

        expect(agentBody(json).agents).toHaveLength(0);
      });

      it('asks the data layer to filter on createdVia', async () => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res } = createReqRes();

        await handlers.listAgentUsage(req, res);

        const [filter] = deps.findAgents.mock.calls[0];
        expect(filter).toMatchObject({ createdVia: 'dashboard' });
      });
    });

    /**
     * The dashboard's card strip renders agent identity, which only reaches the client
     * if the projection asks for it. An agent with no avatar or description is the
     * normal case, not an error — it must arrive as an explicit null.
     */
    describe('collaborators and drafts', () => {
      const collabAgent = mockAgent({
        id: 'agent_collab',
        name: 'Collab',
        author: otherAuthorId,
        collaborators: [callerId.toString()],
      });
      const draftOfAlpha = mockAgent({
        id: 'agent_alpha_draft',
        name: 'Alpha',
        author: callerId,
        draftOf: 'agent_alpha',
        draftBase: 1,
      });
      const postedDraft = mockAgent({
        id: 'agent_alpha_draft_old',
        name: 'Alpha',
        author: otherAuthorId,
        draftOf: 'agent_alpha',
        draftBase: 1,
        postedVersion: 2,
      });

      it('lists an agent the caller collaborates on, flagged as such', async () => {
        const deps = createDeps(baseWorld({ agents: [alpha, collabAgent] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes();
        await handlers.listAgentUsage(req, res);
        const rows = agentBody(json).agents;
        const collab = rows.find((row) => row.agent_id === 'agent_collab');
        expect(collab).toMatchObject({ isAuthor: false, isCollaborator: true });
        expect(rows.find((row) => row.agent_id === 'agent_alpha')).toMatchObject({
          isAuthor: true,
          isCollaborator: false,
        });
      });

      it('never lists a draft, even one the caller authored', async () => {
        const deps = createDeps(baseWorld({ agents: [alpha, draftOfAlpha] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes();
        await handlers.listAgentUsage(req, res);
        expect(agentBody(json).agents.map((row) => row.agent_id)).toEqual(['agent_alpha']);
      });

      it('reports the production version and the count of unposted drafts', async () => {
        const versioned = mockAgent({
          id: 'agent_alpha',
          name: 'Alpha',
          author: callerId,
          versions: [{}, {}, {}] as IAgent['versions'],
        });
        const deps = createDeps(baseWorld({ agents: [versioned, draftOfAlpha, postedDraft] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes();
        await handlers.listAgentUsage(req, res);
        expect(agentBody(json).agents[0]).toMatchObject({
          agent_id: 'agent_alpha',
          version: 3,
          draftCount: 1,
        });
      });
    });

    describe('identity fields', () => {
      it('projects description, avatar, and category from the agent document', async () => {
        const deps = createDeps(
          baseWorld({
            agents: [
              mockAgent({
                id: 'agent_alpha',
                name: 'Alpha',
                author: callerId,
                description: 'Coaches students through case studies.',
                avatar: { filepath: '/images/alpha.png', source: 'local' },
                category: 'course',
                course: 'BADM 350',
              }),
            ],
          }),
        );
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes();

        await handlers.listAgentUsage(req, res);

        const [agent] = agentBody(json).agents;
        expect(agent.description).toBe('Coaches students through case studies.');
        expect(agent.avatar).toEqual({ filepath: '/images/alpha.png', source: 'local' });
        expect(agent.category).toBe('course');
        expect(agent.course).toBe('BADM 350');
      });

      it('reports null for an agent with no description or avatar', async () => {
        const deps = createDeps(baseWorld({ agents: [alpha] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes();

        await handlers.listAgentUsage(req, res);

        const [agent] = agentBody(json).agents;
        expect(agent.description).toBeNull();
        expect(agent.avatar).toBeNull();
        expect(agent.category).toBe('general');
        expect(agent.course).toBeNull();
      });

      it('asks the data layer for the identity fields', async () => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res } = createReqRes();

        await handlers.listAgentUsage(req, res);

        const [, fields] = deps.findAgents.mock.calls[0];
        expect(fields).toContain('description');
        expect(fields).toContain('avatar');
        expect(fields).toContain('category');
        expect(fields).toContain('course');
      });
    });

    describe('security — group scoping', () => {
      it('restricts aggregation to the group memberIds', async () => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res } = createReqRes({ query: { groupId: groupId.toString() } });

        await handlers.listAgentUsage(req, res);

        const scope = deps.aggregateAgentUsage.mock.calls[0][0] as AgentUsageScope;
        expect(scope.userIds).toEqual(expect.arrayContaining([bobId.toString(), anaId.toString()]));
        expect(scope.userIds).toHaveLength(2);
        expect(scope.userIds).not.toContain(zedId.toString());
      });

      it('excludes a non-member’s activity from the counts', async () => {
        const world = baseWorld({
          conversations: [
            convo('agent_alpha', bobId, 4, '2026-07-20T10:00:00.000Z'),
            convo('agent_alpha', zedId, 9, '2026-07-21T10:00:00.000Z'),
          ],
        });
        const deps = createDeps(world);
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes({ query: { groupId: groupId.toString() } });

        await handlers.listAgentUsage(req, res);

        const row = agentBody(json).agents.find((a) => a.agent_id === 'agent_alpha');
        expect(row).toBeDefined();
        expect(row?.conversationCount).toBe(1);
        expect(row?.userCount).toBe(1);
        expect(row?.messageCount).toBe(4);
      });

      it('counts every user when no groupId is supplied', async () => {
        const world = baseWorld({
          conversations: [
            convo('agent_alpha', bobId, 4, '2026-07-20T10:00:00.000Z'),
            convo('agent_alpha', zedId, 9, '2026-07-21T10:00:00.000Z'),
          ],
        });
        const deps = createDeps(world);
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes();

        await handlers.listAgentUsage(req, res);

        const row = agentBody(json).agents.find((a) => a.agent_id === 'agent_alpha');
        expect(row?.conversationCount).toBe(2);
        expect(row?.userCount).toBe(2);
        expect(row?.messageCount).toBe(13);
      });

      it('returns 404 for a groupId that does not exist and never aggregates', async () => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const missingGroupId = new Types.ObjectId().toString();
        const { req, res, status, json } = createReqRes({ query: { groupId: missingGroupId } });

        await handlers.listAgentUsage(req, res);

        expect(status).toHaveBeenCalledWith(404);
        expect(errorBody(json).error).toEqual(expect.any(String));
        expect(deps.aggregateAgentUsage).not.toHaveBeenCalled();
      });

      it('does not silently fall back to unfiltered results for a missing group', async () => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes({
          query: { groupId: new Types.ObjectId().toString() },
        });

        await handlers.listAgentUsage(req, res);

        expect(status).not.toHaveBeenCalledWith(200);
        expect(json.mock.calls[0][0]).not.toHaveProperty('agents');
      });

      it('returns an empty group as an empty scope, not an unscoped one', async () => {
        const deps = createDeps(
          baseWorld({
            groups: [mockGroup({ memberIds: [] })],
            conversations: [convo('agent_alpha', zedId, 5, '2026-07-20T10:00:00.000Z')],
          }),
        );
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes({ query: { groupId: groupId.toString() } });

        await handlers.listAgentUsage(req, res);

        expect(status).toHaveBeenCalledWith(200);
        const row = agentBody(json).agents.find((a) => a.agent_id === 'agent_alpha');
        expect(row?.conversationCount).toBe(0);
        expect(row?.userCount).toBe(0);
      });
    });

    describe('security — NoSQL operator injection', () => {
      it('rejects an object-shaped groupId before it reaches any query', async () => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes({ query: { groupId: { $ne: '' } } });

        await handlers.listAgentUsage(req, res);

        expect(status).toHaveBeenCalledWith(400);
        expect(errorBody(json).error).toEqual(expect.any(String));
        expect(deps.findGroupById).not.toHaveBeenCalled();
        expect(deps.aggregateAgentUsage).not.toHaveBeenCalled();
      });

      it('rejects a nested operator groupId such as ?groupId[$gt]=', async () => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status } = createReqRes({ query: { groupId: { $gt: '' } } });

        await handlers.listAgentUsage(req, res);

        expect(status).toHaveBeenCalledWith(400);
        expect(deps.findGroupById).not.toHaveBeenCalled();
      });

      it('rejects an array-shaped groupId', async () => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status } = createReqRes({
          query: { groupId: [groupId.toString(), new Types.ObjectId().toString()] },
        });

        await handlers.listAgentUsage(req, res);

        expect(status).toHaveBeenCalledWith(400);
        expect(deps.findGroupById).not.toHaveBeenCalled();
      });

      it.each<string>(['notanid', 'zzz', '123', '  ', 'agent_alpha', `${groupId.toString()}x`])(
        'answers 404 — never 500 — for the malformed groupId %p',
        async (malformed) => {
          const deps = createDeps(baseWorld());
          const handlers = createAdminUsageHandlers(deps);
          const { req, res, status, json } = createReqRes({ query: { groupId: malformed } });

          await handlers.listAgentUsage(req, res);

          expect(status).toHaveBeenCalledWith(404);
          expect(status).not.toHaveBeenCalledWith(500);
          expect(errorBody(json).error).toEqual(expect.any(String));
          expect(deps.findGroupById).not.toHaveBeenCalled();
          expect(deps.aggregateAgentUsage).not.toHaveBeenCalled();
        },
      );

      it('does not fall back to unfiltered results for a malformed groupId', async () => {
        const deps = createDeps(
          baseWorld({
            conversations: [convo('agent_alpha', zedId, 5, '2026-07-20T10:00:00.000Z')],
          }),
        );
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes({ query: { groupId: 'notanid' } });

        await handlers.listAgentUsage(req, res);

        expect(status).not.toHaveBeenCalledWith(200);
        expect(json.mock.calls[0][0]).not.toHaveProperty('agents');
      });

      it('passes the groupId through as a plain string when valid', async () => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res } = createReqRes({ query: { groupId: groupId.toString() } });

        await handlers.listAgentUsage(req, res);

        expect(deps.findGroupById).toHaveBeenCalled();
        const passed = deps.findGroupById.mock.calls[0][0];
        expect(typeof passed).toBe('string');
        expect(passed).toBe(groupId.toString());
      });
    });

    describe('input validation — days', () => {
      function sinceOf(deps: TestDeps): Date {
        return (deps.aggregateAgentUsage.mock.calls[0][0] as AgentUsageScope).since;
      }

      it('defaults to 30 days when absent', async () => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res } = createReqRes();

        await handlers.listAgentUsage(req, res);

        expect(sinceOf(deps).getTime()).toBe(NOW.getTime() - 30 * DAY_MS);
      });

      it.each<[string, number]>([
        ['7', 7],
        ['1', 1],
        ['365', 365],
        ['0', 1],
        ['-5', 1],
        ['99999', 365],
        ['366', 365],
        ['abc', 30],
        ['', 30],
        ['NaN', 30],
        ['30.9', 30],
      ])('resolves days=%p to %p effective days', async (raw, expected) => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status } = createReqRes({ query: { days: raw } });

        await handlers.listAgentUsage(req, res);

        expect(status).toHaveBeenCalledWith(200);
        expect(sinceOf(deps).getTime()).toBe(NOW.getTime() - expected * DAY_MS);
      });

      it.each<string>(['0', '-5', '99999', 'abc', '', 'NaN', 'Infinity', '1e400'])(
        'never lets a NaN or out-of-range window reach the aggregation for days=%p',
        async (raw) => {
          const deps = createDeps(baseWorld());
          const handlers = createAdminUsageHandlers(deps);
          const { req, res } = createReqRes({ query: { days: raw } });

          await handlers.listAgentUsage(req, res);

          const since = sinceOf(deps);
          expect(since).toBeInstanceOf(Date);
          expect(Number.isNaN(since.getTime())).toBe(false);
          const days = (NOW.getTime() - since.getTime()) / DAY_MS;
          expect(days).toBeGreaterThanOrEqual(1);
          expect(days).toBeLessThanOrEqual(365);
        },
      );

      it('rejects an object-shaped days param rather than coercing it', async () => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res } = createReqRes({ query: { days: { $gt: '1' } } });

        await handlers.listAgentUsage(req, res);

        if (deps.aggregateAgentUsage.mock.calls.length > 0) {
          const since = sinceOf(deps);
          expect(Number.isNaN(since.getTime())).toBe(false);
          const days = (NOW.getTime() - since.getTime()) / DAY_MS;
          expect(days).toBe(30);
        }
      });

      it('actually filters activity older than the window', async () => {
        const world = baseWorld({
          conversations: [
            convo('agent_alpha', bobId, 3, '2026-07-27T10:00:00.000Z'),
            convo('agent_alpha', bobId, 50, '2026-01-01T10:00:00.000Z'),
          ],
        });
        const deps = createDeps(world);
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes({ query: { days: '7' } });

        await handlers.listAgentUsage(req, res);

        const row = agentBody(json).agents.find((a) => a.agent_id === 'agent_alpha');
        expect(row?.conversationCount).toBe(1);
        expect(row?.messageCount).toBe(3);
      });
    });

    describe('correctness', () => {
      it('counts DISTINCT users, not conversations', async () => {
        const world = baseWorld({
          conversations: [
            convo('agent_alpha', bobId, 2, '2026-07-20T10:00:00.000Z'),
            convo('agent_alpha', bobId, 3, '2026-07-21T10:00:00.000Z'),
            convo('agent_alpha', bobId, 4, '2026-07-22T10:00:00.000Z'),
          ],
        });
        const deps = createDeps(world);
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes();

        await handlers.listAgentUsage(req, res);

        const row = agentBody(json).agents.find((a) => a.agent_id === 'agent_alpha');
        expect(row?.conversationCount).toBe(3);
        expect(row?.userCount).toBe(1);
        expect(row?.messageCount).toBe(9);
      });

      it('includes agents with zero activity, fully zero-filled', async () => {
        const world = baseWorld({
          conversations: [convo('agent_alpha', bobId, 2, '2026-07-20T10:00:00.000Z')],
        });
        const deps = createDeps(world);
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes();

        await handlers.listAgentUsage(req, res);

        const row = agentBody(json).agents.find((a) => a.agent_id === 'agent_delta');
        expect(row).toBeDefined();
        expect(row?.conversationCount).toBe(0);
        expect(row?.userCount).toBe(0);
        expect(row?.messageCount).toBe(0);
        expect(row?.lastActivity).toBeNull();
      });

      it('reports lastActivity as the most recent ISO timestamp', async () => {
        const world = baseWorld({
          conversations: [
            convo('agent_alpha', bobId, 1, '2026-07-10T08:00:00.000Z'),
            convo('agent_alpha', anaId, 1, '2026-07-24T09:30:00.000Z'),
            convo('agent_alpha', bobId, 1, '2026-07-18T08:00:00.000Z'),
          ],
        });
        const deps = createDeps(world);
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes();

        await handlers.listAgentUsage(req, res);

        const row = agentBody(json).agents.find((a) => a.agent_id === 'agent_alpha');
        expect(row?.lastActivity).toBe('2026-07-24T09:30:00.000Z');
      });

      it('orders by latest activity desc, then name asc', async () => {
        const world = baseWorld({
          conversations: [
            convo('agent_beta', bobId, 1, '2026-07-10T10:00:00.000Z'),
            convo('agent_beta', anaId, 1, '2026-07-10T10:00:00.000Z'),
            convo('agent_beta', zedId, 1, '2026-07-10T10:00:00.000Z'),
            convo('agent_delta', bobId, 1, '2026-07-24T10:00:00.000Z'),
            convo('agent_alpha', anaId, 1, '2026-07-24T10:00:00.000Z'),
          ],
        });
        const deps = createDeps(world);
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes();

        await handlers.listAgentUsage(req, res);

        expect(agentBody(json).agents.map((a) => a.agent_id)).toEqual([
          'agent_alpha',
          'agent_delta',
          'agent_beta',
        ]);
      });

      it('places zero-activity agents last, name-sorted among themselves', async () => {
        const world = baseWorld({
          agents: [alpha, delta],
          editableAgentObjectIds: [],
          conversations: [],
        });
        const deps = createDeps(world);
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes();

        await handlers.listAgentUsage(req, res);

        expect(agentBody(json).agents.map((a) => a.name)).toEqual(['Alpha', 'Delta']);
      });

      it('returns exactly the documented item shape', async () => {
        const world = baseWorld({
          agents: [alpha],
          editableAgentObjectIds: [],
          conversations: [convo('agent_alpha', bobId, 2, '2026-07-20T10:00:00.000Z')],
        });
        const deps = createDeps(world);
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes();

        await handlers.listAgentUsage(req, res);

        const [row] = agentBody(json).agents;
        expect(Object.keys(row).sort()).toEqual([
          'agent_id',
          'avatar',
          'canDelete',
          'category',
          'conversationCount',
          'course',
          'description',
          'draftCount',
          'embed',
          'isAuthor',
          'isCoAdmin',
          'isCollaborator',
          'lastActivity',
          'messageCount',
          'name',
          'owner',
          'transcripts',
          'userCount',
          'version',
        ]);
        expect(row.agent_id).toBe('agent_alpha');
        expect(row.name).toBe('Alpha');
      });

      it('does not crash on an agent with no name', async () => {
        const nameless = mockAgent({ id: 'agent_nameless', name: undefined, author: callerId });
        const deps = createDeps(
          baseWorld({ agents: [nameless], editableAgentObjectIds: [], conversations: [] }),
        );
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes();

        await handlers.listAgentUsage(req, res);

        expect(status).toHaveBeenCalledWith(200);
        expect(agentBody(json).agents[0].agent_id).toBe('agent_nameless');
        expect(typeof agentBody(json).agents[0].name).toBe('string');
      });

      it('handles unicode agent names without mangling them', async () => {
        const unicode = mockAgent({
          id: 'agent_ünicode',
          name: '日本語 エージェント',
          author: callerId,
        });
        const deps = createDeps(
          baseWorld({ agents: [unicode], editableAgentObjectIds: [], conversations: [] }),
        );
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes();

        await handlers.listAgentUsage(req, res);

        expect(agentBody(json).agents[0].name).toBe('日本語 エージェント');
      });

      it('does not double-count when an agent is both authored and ACL-granted', async () => {
        const deps = createDeps(
          baseWorld({
            agents: [alpha],
            editableAgentObjectIds: [alpha._id as Types.ObjectId],
            conversations: [convo('agent_alpha', bobId, 2, '2026-07-20T10:00:00.000Z')],
          }),
        );
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes();

        await handlers.listAgentUsage(req, res);

        expect(agentBody(json).agents).toHaveLength(1);
        expect(agentBody(json).agents[0].conversationCount).toBe(1);
        expect(agentBody(json).agents[0].messageCount).toBe(2);
        expect(agentBody(json).agents[0].userCount).toBe(1);
      });
    });

    describe('error handling', () => {
      const leaky = new Error('ECONNREFUSED mongodb://root:pa55w0rd@10.0.0.7:27017/LibreChat');

      it.each<[string, () => DepOverrides]>([
        [
          'findAccessibleResources',
          () => ({ findAccessibleResources: jest.fn().mockRejectedValue(leaky) }),
        ],
        ['findAgents', () => ({ findAgents: jest.fn().mockRejectedValue(leaky) })],
        [
          'aggregateAgentUsage',
          () => ({ aggregateAgentUsage: jest.fn().mockRejectedValue(leaky) }),
        ],
      ])('returns 500 without leaking internals when %s rejects', async (_name, makeOverride) => {
        const deps = createDeps(baseWorld(), makeOverride());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes();

        await handlers.listAgentUsage(req, res);

        expect(status).toHaveBeenCalledWith(500);
        const body = errorBody(json);
        expect(typeof body.error).toBe('string');
        expect(body).not.toHaveProperty('stack');
        expect(JSON.stringify(body)).not.toContain('pa55w0rd');
        expect(JSON.stringify(body)).not.toContain('ECONNREFUSED');
      });

      it('returns 500 when the group lookup rejects', async () => {
        const deps = createDeps(baseWorld(), {
          findGroupById: jest.fn().mockRejectedValue(leaky),
        });
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes({
          query: { groupId: groupId.toString() },
        });

        await handlers.listAgentUsage(req, res);

        expect(status).toHaveBeenCalledWith(500);
        expect(JSON.stringify(errorBody(json))).not.toContain('pa55w0rd');
      });
    });
  });

  /* ================================================================ *
   * listAgentStudentUsage
   * ================================================================ */

  describe('listAgentStudentUsage', () => {
    const params = { agent_id: 'agent_alpha' };

    describe('security', () => {
      it('returns 403 and performs no aggregation for an agent the caller cannot edit', async () => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes({ params: { agent_id: 'agent_gamma' } });

        await handlers.listAgentStudentUsage(req, res);

        expect(status).toHaveBeenCalledWith(403);
        expect(errorBody(json).error).toEqual(expect.any(String));
        expect(deps.aggregateStudentUsage).not.toHaveBeenCalled();
      });

      it('returns 403 — never 404 or an empty 200 — for an agent that does not exist', async () => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes({ params: { agent_id: 'agent_nope' } });

        await handlers.listAgentStudentUsage(req, res);

        expect(status).toHaveBeenCalledWith(403);
        expect(status).not.toHaveBeenCalledWith(404);
        expect(status).not.toHaveBeenCalledWith(200);
        expect(json.mock.calls[0][0]).not.toHaveProperty('students');
        expect(deps.aggregateStudentUsage).not.toHaveBeenCalled();
      });

      it('allows an ACL-granted (non-authored) agent', async () => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status } = createReqRes({ params: { agent_id: 'agent_beta' } });

        await handlers.listAgentStudentUsage(req, res);

        expect(status).toHaveBeenCalledWith(200);
        expect(deps.aggregateStudentUsage).toHaveBeenCalled();
      });

      it('rejects an unauthenticated caller before any lookup', async () => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status } = createReqRes({ params, user: undefined });

        await handlers.listAgentStudentUsage(req, res);

        expect(status).toHaveBeenCalledWith(401);
        expect(deps.findAgents).not.toHaveBeenCalled();
        expect(deps.aggregateStudentUsage).not.toHaveBeenCalled();
      });

      it('rejects a non-string agent_id without querying', async () => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status } = createReqRes({
          params: { agent_id: ['agent_alpha', 'agent_gamma'] },
        });

        await handlers.listAgentStudentUsage(req, res);

        expect(status).toHaveBeenCalledWith(400);
        expect(deps.aggregateStudentUsage).not.toHaveBeenCalled();
      });

      it('passes agent_id to the aggregation as a plain string', async () => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res } = createReqRes({ params });

        await handlers.listAgentStudentUsage(req, res);

        const scope = deps.aggregateStudentUsage.mock.calls[0][0] as StudentUsageScope;
        expect(typeof scope.agentId).toBe('string');
        expect(scope.agentId).toBe('agent_alpha');
      });

      it('rejects an object-shaped groupId before it reaches any query', async () => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status } = createReqRes({ params, query: { groupId: { $ne: '' } } });

        await handlers.listAgentStudentUsage(req, res);

        expect(status).toHaveBeenCalledWith(400);
        expect(deps.findGroupById).not.toHaveBeenCalled();
        expect(deps.aggregateStudentUsage).not.toHaveBeenCalled();
      });

      it('returns 404 for a groupId that does not exist and never aggregates', async () => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status } = createReqRes({
          params,
          query: { groupId: new Types.ObjectId().toString() },
        });

        await handlers.listAgentStudentUsage(req, res);

        expect(status).toHaveBeenCalledWith(404);
        expect(deps.aggregateStudentUsage).not.toHaveBeenCalled();
      });

      it.each<string>(['notanid', 'zzz', '123', '  ', 'agent_alpha', `${groupId.toString()}x`])(
        'answers 404 — never 500 — for the malformed groupId %p',
        async (malformed) => {
          const deps = createDeps(baseWorld());
          const handlers = createAdminUsageHandlers(deps);
          const { req, res, status, json } = createReqRes({
            params,
            query: { groupId: malformed },
          });

          await handlers.listAgentStudentUsage(req, res);

          expect(status).toHaveBeenCalledWith(404);
          expect(status).not.toHaveBeenCalledWith(500);
          expect(errorBody(json).error).toEqual(expect.any(String));
          expect(deps.findGroupById).not.toHaveBeenCalled();
          expect(deps.aggregateStudentUsage).not.toHaveBeenCalled();
        },
      );

      it('does not fall back to an unfiltered student list for a malformed groupId', async () => {
        const deps = createDeps(
          baseWorld({
            conversations: [convo('agent_alpha', zedId, 5, '2026-07-20T10:00:00.000Z')],
          }),
        );
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes({
          params,
          query: { groupId: 'notanid' },
        });

        await handlers.listAgentStudentUsage(req, res);

        expect(status).not.toHaveBeenCalledWith(200);
        expect(json.mock.calls[0][0]).not.toHaveProperty('students');
      });
    });

    describe('group membership', () => {
      it('includes a group member with ZERO activity, zero-filled', async () => {
        const world = baseWorld({
          conversations: [convo('agent_alpha', bobId, 6, '2026-07-20T10:00:00.000Z')],
        });
        const deps = createDeps(world);
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes({
          params,
          query: { groupId: groupId.toString() },
        });

        await handlers.listAgentStudentUsage(req, res);

        expect(status).toHaveBeenCalledWith(200);
        const { students } = studentBody(json);
        const nonParticipant = students.find((s) => s.userId === anaId.toString());
        expect(nonParticipant).toBeDefined();
        expect(nonParticipant?.conversationCount).toBe(0);
        expect(nonParticipant?.messageCount).toBe(0);
        expect(nonParticipant?.lastActivity).toBeNull();
        expect(nonParticipant?.name).toBe('Ana Member');
        expect(nonParticipant?.email).toBe('ana@illinois.edu');
      });

      it('lists every group member even when nobody used the agent', async () => {
        const deps = createDeps(baseWorld({ conversations: [] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes({
          params,
          query: { groupId: groupId.toString() },
        });

        await handlers.listAgentStudentUsage(req, res);

        const ids = studentBody(json)
          .students.map((s) => s.userId)
          .sort();
        expect(ids).toEqual([bobId.toString(), anaId.toString()].sort());
        expect(studentBody(json).students.every((s) => s.conversationCount === 0)).toBe(true);
      });

      it('excludes a non-member even when they used the agent', async () => {
        const world = baseWorld({
          conversations: [
            convo('agent_alpha', bobId, 2, '2026-07-20T10:00:00.000Z'),
            convo('agent_alpha', zedId, 20, '2026-07-21T10:00:00.000Z'),
          ],
        });
        const deps = createDeps(world);
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes({
          params,
          query: { groupId: groupId.toString() },
        });

        await handlers.listAgentStudentUsage(req, res);

        const ids = studentBody(json).students.map((s) => s.userId);
        expect(ids).not.toContain(zedId.toString());
        expect(ids).toHaveLength(2);
      });

      it('restricts the aggregation scope to plain-string member ids', async () => {
        const deps = createDeps(baseWorld());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res } = createReqRes({ params, query: { groupId: groupId.toString() } });

        await handlers.listAgentStudentUsage(req, res);

        const scope = deps.aggregateStudentUsage.mock.calls[0][0] as StudentUsageScope;
        expect(scope.userIds).toEqual(expect.arrayContaining([bobId.toString(), anaId.toString()]));
        expect(scope.userIds?.every((id) => typeof id === 'string')).toBe(true);
      });

      it('returns an empty student list for an empty group', async () => {
        const deps = createDeps(
          baseWorld({
            groups: [mockGroup({ memberIds: [] })],
            conversations: [convo('agent_alpha', zedId, 5, '2026-07-20T10:00:00.000Z')],
          }),
        );
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes({
          params,
          query: { groupId: groupId.toString() },
        });

        await handlers.listAgentStudentUsage(req, res);

        expect(status).toHaveBeenCalledWith(200);
        expect(studentBody(json).students).toEqual([]);
      });

      it('without a groupId, lists only users with activity', async () => {
        const world = baseWorld({
          conversations: [
            convo('agent_alpha', bobId, 2, '2026-07-20T10:00:00.000Z'),
            convo('agent_alpha', zedId, 3, '2026-07-21T10:00:00.000Z'),
          ],
        });
        const deps = createDeps(world);
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes({ params });

        await handlers.listAgentStudentUsage(req, res);

        const ids = studentBody(json)
          .students.map((s) => s.userId)
          .sort();
        expect(ids).toEqual([bobId.toString(), zedId.toString()].sort());
      });
    });

    describe('correctness', () => {
      it('returns the documented envelope and item shape', async () => {
        const world = baseWorld({
          conversations: [convo('agent_alpha', bobId, 4, '2026-07-20T10:00:00.000Z')],
        });
        const deps = createDeps(world);
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes({ params });

        await handlers.listAgentStudentUsage(req, res);

        const body = studentBody(json);
        expect(body.agent_id).toBe('agent_alpha');
        expect(body.students).toHaveLength(1);
        expect(Object.keys(body.students[0]).sort()).toEqual([
          'conversationCount',
          'email',
          'lastActivity',
          'messageCount',
          'name',
          'userId',
        ]);
      });

      it('sums messages across a student’s conversations', async () => {
        const world = baseWorld({
          conversations: [
            convo('agent_alpha', bobId, 2, '2026-07-20T10:00:00.000Z'),
            convo('agent_alpha', bobId, 5, '2026-07-22T10:00:00.000Z'),
          ],
        });
        const deps = createDeps(world);
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes({ params });

        await handlers.listAgentStudentUsage(req, res);

        const row = studentBody(json).students.find((s) => s.userId === bobId.toString());
        expect(row?.conversationCount).toBe(2);
        expect(row?.messageCount).toBe(7);
      });

      it('reports lastActivity as the most recent ISO timestamp', async () => {
        const world = baseWorld({
          conversations: [
            convo('agent_alpha', bobId, 1, '2026-07-11T05:00:00.000Z'),
            convo('agent_alpha', bobId, 1, '2026-07-25T16:45:00.000Z'),
          ],
        });
        const deps = createDeps(world);
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes({ params });

        await handlers.listAgentStudentUsage(req, res);

        const row = studentBody(json).students.find((s) => s.userId === bobId.toString());
        expect(row?.lastActivity).toBe('2026-07-25T16:45:00.000Z');
      });

      it('orders by conversationCount desc, then name asc', async () => {
        const carl = mockUser({ name: 'Carl Member', email: 'carl@illinois.edu' });
        const world = baseWorld({
          users: [bob, ana, carl],
          groups: [
            mockGroup({
              memberIds: [bobId.toString(), anaId.toString(), String(carl._id)],
            }),
          ],
          conversations: [
            convo('agent_alpha', bobId, 1, '2026-07-20T10:00:00.000Z'),
            convo('agent_alpha', anaId, 1, '2026-07-20T10:00:00.000Z'),
            convo('agent_alpha', anaId, 1, '2026-07-21T10:00:00.000Z'),
          ],
        });
        const deps = createDeps(world);
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes({
          params,
          query: { groupId: groupId.toString() },
        });

        await handlers.listAgentStudentUsage(req, res);

        expect(studentBody(json).students.map((s) => s.name)).toEqual([
          'Ana Member',
          'Bob Member',
          'Carl Member',
        ]);
      });

      it('defaults the window to 30 days and clamps it to 1..365', async () => {
        const cases: Array<[string | undefined, number]> = [
          [undefined, 30],
          ['0', 1],
          ['-5', 1],
          ['99999', 365],
          ['abc', 30],
          ['', 30],
          ['14', 14],
        ];

        for (const [raw, expected] of cases) {
          const deps = createDeps(baseWorld());
          const handlers = createAdminUsageHandlers(deps);
          const { req, res } = createReqRes({
            params,
            query: raw === undefined ? {} : { days: raw },
          });

          await handlers.listAgentStudentUsage(req, res);

          const scope = deps.aggregateStudentUsage.mock.calls[0][0] as StudentUsageScope;
          expect(Number.isNaN(scope.since.getTime())).toBe(false);
          expect(scope.since.getTime()).toBe(NOW.getTime() - expected * DAY_MS);
        }
      });

      it('excludes activity older than the window', async () => {
        const world = baseWorld({
          conversations: [
            convo('agent_alpha', bobId, 1, '2026-07-27T10:00:00.000Z'),
            convo('agent_alpha', bobId, 99, '2025-01-01T10:00:00.000Z'),
          ],
        });
        const deps = createDeps(world);
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes({ params, query: { days: '7' } });

        await handlers.listAgentStudentUsage(req, res);

        const row = studentBody(json).students.find((s) => s.userId === bobId.toString());
        expect(row?.conversationCount).toBe(1);
        expect(row?.messageCount).toBe(1);
      });

      it('still lists a student whose user record no longer resolves', async () => {
        const ghostId = new Types.ObjectId();
        const world = baseWorld({
          users: [bob],
          groups: [mockGroup({ memberIds: [bobId.toString(), ghostId.toString()] })],
          conversations: [convo('agent_alpha', ghostId, 3, '2026-07-20T10:00:00.000Z')],
        });
        const deps = createDeps(world);
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes({
          params,
          query: { groupId: groupId.toString() },
        });

        await handlers.listAgentStudentUsage(req, res);

        expect(status).toHaveBeenCalledWith(200);
        const ghost = studentBody(json).students.find((s) => s.userId === ghostId.toString());
        expect(ghost).toBeDefined();
        expect(typeof ghost?.name).toBe('string');
        expect(typeof ghost?.email).toBe('string');
        expect(ghost?.conversationCount).toBe(1);
        expect(ghost?.messageCount).toBe(3);
      });
    });

    describe('error handling', () => {
      const leaky = new Error('ECONNREFUSED mongodb://root:pa55w0rd@10.0.0.7:27017/LibreChat');

      it.each<[string, () => DepOverrides]>([
        ['findAgents', () => ({ findAgents: jest.fn().mockRejectedValue(leaky) })],
        [
          'aggregateStudentUsage',
          () => ({ aggregateStudentUsage: jest.fn().mockRejectedValue(leaky) }),
        ],
        ['findUsers', () => ({ findUsers: jest.fn().mockRejectedValue(leaky) })],
      ])('returns 500 without leaking internals when %s rejects', async (_name, makeOverride) => {
        const world = baseWorld({
          conversations: [convo('agent_alpha', bobId, 3, '2026-07-20T10:00:00.000Z')],
        });
        const deps = createDeps(world, makeOverride());
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes({ params });

        await handlers.listAgentStudentUsage(req, res);

        expect(status).toHaveBeenCalledWith(500);
        const body = errorBody(json);
        expect(typeof body.error).toBe('string');
        expect(body).not.toHaveProperty('stack');
        expect(JSON.stringify(body)).not.toContain('pa55w0rd');
        expect(JSON.stringify(body)).not.toContain('ECONNREFUSED');
      });

      it('returns 500 when the group lookup rejects', async () => {
        const deps = createDeps(baseWorld(), {
          findGroupById: jest.fn().mockRejectedValue(leaky),
        });
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes({
          params,
          query: { groupId: groupId.toString() },
        });

        await handlers.listAgentStudentUsage(req, res);

        expect(status).toHaveBeenCalledWith(500);
        expect(JSON.stringify(errorBody(json))).not.toContain('pa55w0rd');
      });
    });
  });

  /* ================================================================ *
   * Federated rosters.
   *
   * Every GiesChat user signs in through Illinois SSO, so `memberIds`
   * holds `idOnTheSource` (an Entra GUID) while conversations key on the
   * mongo `_id`. Treating a memberId as a user id therefore matches zero
   * activity and resolves zero names — a silently blank roster rather
   * than an error, which is the worse failure for a professor.
   * ================================================================ */

  describe('federated (SSO) group rosters', () => {
    const params = { agent_id: 'agent_alpha' };
    const federatedGroupId = new Types.ObjectId();

    const samGuid = '6f1b1e2a-1111-4000-8000-0000000000aa';
    const kimGuid = '6f1b1e2a-1111-4000-8000-0000000000bb';
    const unknownGuid = '6f1b1e2a-1111-4000-8000-0000000000ff';

    const samId = new Types.ObjectId();
    const kimId = new Types.ObjectId();

    const sam = mockUser({
      _id: samId,
      name: 'Sam Federated',
      email: 'sam@illinois.edu',
      idOnTheSource: samGuid,
    });
    const kim = mockUser({
      _id: kimId,
      name: 'Kim Federated',
      email: 'kim@illinois.edu',
      idOnTheSource: kimGuid,
    });

    function federatedWorld(
      memberIds: string[],
      conversations: ConversationFixture[] = [],
      users: IUser[] = [sam, kim, zed],
    ): WorldFixture {
      return baseWorld({
        users,
        groups: [mockGroup({ _id: federatedGroupId, memberIds })],
        conversations,
      });
    }

    const query = { groupId: federatedGroupId.toString() };

    it('resolves GUID members to their user ids before aggregating student usage', async () => {
      const deps = createDeps(
        federatedWorld(
          [samGuid, kimGuid],
          [convo('agent_alpha', samId, 5, '2026-07-20T10:00:00Z')],
        ),
      );
      const handlers = createAdminUsageHandlers(deps);
      const { req, res } = createReqRes({ params, query });

      await handlers.listAgentStudentUsage(req, res);

      const scope = deps.aggregateStudentUsage.mock.calls[0][0] as StudentUsageScope;
      expect(scope.userIds).toEqual(expect.arrayContaining([samId.toString(), kimId.toString()]));
      expect(scope.userIds).toHaveLength(2);
      expect(scope.userIds).not.toContain(samGuid);
      expect(scope.userIds).not.toContain(kimGuid);
    });

    it('returns real names, emails and counts for a GUID roster', async () => {
      const deps = createDeps(
        federatedWorld(
          [samGuid, kimGuid],
          [
            convo('agent_alpha', samId, 5, '2026-07-20T10:00:00Z'),
            convo('agent_alpha', samId, 2, '2026-07-22T10:00:00Z'),
          ],
        ),
      );
      const handlers = createAdminUsageHandlers(deps);
      const { req, res, status, json } = createReqRes({ params, query });

      await handlers.listAgentStudentUsage(req, res);

      expect(status).toHaveBeenCalledWith(200);
      const { students } = studentBody(json);
      expect(students).toHaveLength(2);

      const active = students.find((s) => s.userId === samId.toString());
      expect(active?.name).toBe('Sam Federated');
      expect(active?.email).toBe('sam@illinois.edu');
      expect(active?.conversationCount).toBe(2);
      expect(active?.messageCount).toBe(7);
      expect(active?.lastActivity).toBe('2026-07-22T10:00:00.000Z');

      const inactive = students.find((s) => s.userId === kimId.toString());
      expect(inactive?.name).toBe('Kim Federated');
      expect(inactive?.email).toBe('kim@illinois.edu');
      expect(inactive?.conversationCount).toBe(0);
    });

    it('does not report a whole GUID class as inactive on the agent view', async () => {
      const deps = createDeps(
        federatedWorld(
          [samGuid, kimGuid],
          [
            convo('agent_alpha', samId, 4, '2026-07-20T10:00:00Z'),
            convo('agent_alpha', kimId, 3, '2026-07-21T10:00:00Z'),
            convo('agent_alpha', zedId, 9, '2026-07-21T10:00:00Z'),
          ],
        ),
      );
      const handlers = createAdminUsageHandlers(deps);
      const { req, res, status, json } = createReqRes({ query });

      await handlers.listAgentUsage(req, res);

      expect(status).toHaveBeenCalledWith(200);
      const row = agentBody(json).agents.find((a) => a.agent_id === 'agent_alpha');
      expect(row?.conversationCount).toBe(2);
      expect(row?.userCount).toBe(2);
      expect(row?.messageCount).toBe(7);
    });

    it('resolves a roster that mixes GUIDs and raw ObjectIds', async () => {
      const deps = createDeps(
        federatedWorld(
          [samGuid, bobId.toString()],
          [convo('agent_alpha', bobId, 6, '2026-07-20T10:00:00Z')],
          [sam, bob, zed],
        ),
      );
      const handlers = createAdminUsageHandlers(deps);
      const { req, res, status, json } = createReqRes({ params, query });

      await handlers.listAgentStudentUsage(req, res);

      expect(status).toHaveBeenCalledWith(200);
      const { students } = studentBody(json);
      expect(students.map((s) => s.name).sort()).toEqual(['Bob Member', 'Sam Federated']);
      const bobRow = students.find((s) => s.userId === bobId.toString());
      expect(bobRow?.email).toBe('bob@illinois.edu');
      expect(bobRow?.conversationCount).toBe(1);
      expect(bobRow?.messageCount).toBe(6);
    });

    it('does not collapse two member ids that name the same user into two rows', async () => {
      const deps = createDeps(
        federatedWorld(
          [samGuid, samId.toString()],
          [convo('agent_alpha', samId, 3, '2026-07-20T10:00:00Z')],
        ),
      );
      const handlers = createAdminUsageHandlers(deps);
      const { req, res, json } = createReqRes({ params, query });

      await handlers.listAgentStudentUsage(req, res);

      const { students } = studentBody(json);
      expect(students).toHaveLength(1);
      expect(students[0].userId).toBe(samId.toString());
      expect(students[0].conversationCount).toBe(1);
    });

    it('still lists a member GUID that resolves to no user', async () => {
      const deps = createDeps(federatedWorld([samGuid, unknownGuid]));
      const handlers = createAdminUsageHandlers(deps);
      const { req, res, status, json } = createReqRes({ params, query });

      await handlers.listAgentStudentUsage(req, res);

      expect(status).toHaveBeenCalledWith(200);
      const { students } = studentBody(json);
      expect(students).toHaveLength(2);
      const orphan = students.find((s) => s.userId === unknownGuid);
      expect(orphan).toBeDefined();
      expect(orphan?.name).toBe('');
      expect(orphan?.conversationCount).toBe(0);
    });

    it('reads the roster once, not once per handler stage', async () => {
      const deps = createDeps(
        federatedWorld(
          [samGuid, kimGuid],
          [convo('agent_alpha', samId, 1, '2026-07-20T10:00:00Z')],
        ),
      );
      const handlers = createAdminUsageHandlers(deps);
      const { req, res } = createReqRes({ params, query });

      await handlers.listAgentStudentUsage(req, res);

      expect(deps.findUsers).toHaveBeenCalledTimes(1);
    });

    it('never reads the roster for an empty group', async () => {
      const deps = createDeps(federatedWorld([]));
      const handlers = createAdminUsageHandlers(deps);
      const { req, res, status, json } = createReqRes({ params, query });

      await handlers.listAgentStudentUsage(req, res);

      expect(status).toHaveBeenCalledWith(200);
      expect(studentBody(json).students).toEqual([]);
      expect(deps.findUsers).not.toHaveBeenCalled();
    });
  });
  /* ================================================================ *
   * listAgentAnalytics
   * ================================================================ */

  describe('listAgentAnalytics', () => {
    const populatedRaw: AgentAnalyticsRaw = {
      conversationCount: 10,
      activeStudents: 4,
      returningStudents: 3,
      assistantMessageCount: 100,
      erroredMessageCount: 5,
      turnDistribution: [
        { turns: 1, conversations: 2 },
        { turns: 4, conversations: 8 },
      ],
      studentDistribution: [
        { conversations: 1, students: 1 },
        { conversations: 3, students: 3 },
      ],
      daily: [{ date: '2026-07-28', conversations: 10 }],
    };

    it('narrows to the requested source and refuses an unknown one', async () => {
      const aggregateAgentAnalytics = jest.fn(async () => populatedRaw);
      const handlers = createAdminUsageHandlers(
        createDeps(baseWorld(), { aggregateAgentAnalytics }),
      );

      const api = createReqRes({ query: { source: 'api' } });
      await handlers.listAgentAnalytics(api.req, api.res);
      expect(api.status).toHaveBeenCalledWith(200);
      expect(aggregateAgentAnalytics).toHaveBeenLastCalledWith(
        expect.objectContaining({ match: { apiKeyId: { $exists: true } } }),
      );

      const bogus = createReqRes({ query: { source: 'bogus' } });
      await handlers.listAgentAnalytics(bogus.req, bogus.res);
      expect(bogus.status).toHaveBeenCalledWith(400);
    });

    it('shapes raw distributions into the dashboard response', async () => {
      const deps = createDeps(baseWorld(), {
        aggregateAgentAnalytics: jest.fn(async () => populatedRaw),
      });
      const handlers = createAdminUsageHandlers(deps);
      const { req, res, status, json } = createReqRes({ query: { days: '7' } });

      await handlers.listAgentAnalytics(req, res);

      expect(status).toHaveBeenCalledWith(200);
      const body = analyticsBody(json);
      expect(body.conversationCount).toBe(10);
      expect(body.activeStudents).toBe(4);
      expect(body.medianTurns).toBe(4);
      expect(body.returnRate).toBeCloseTo(0.75);
      expect(body.oneTurnShare).toBeCloseTo(0.2);
      expect(body.errorRate).toBeCloseTo(0.05);
      expect(body.depthBuckets).toEqual([
        { label: '1', count: 2 },
        { label: '2', count: 0 },
        { label: '3', count: 0 },
        { label: '4\u20135', count: 8 },
        { label: '6\u20139', count: 0 },
        { label: '10+', count: 0 },
      ]);
      expect(body.reachBuckets).toEqual([
        { label: '1', count: 1 },
        { label: '2\u20134', count: 3 },
        { label: '5\u20139', count: 0 },
        { label: '10+', count: 0 },
      ]);
    });

    it('zero-fills every day of the window, inclusive of both ends', async () => {
      const deps = createDeps(baseWorld(), {
        aggregateAgentAnalytics: jest.fn(async () => populatedRaw),
      });
      const handlers = createAdminUsageHandlers(deps);
      const { req, res, json } = createReqRes({ query: { days: '7' } });

      await handlers.listAgentAnalytics(req, res);

      const { dailyActivity } = analyticsBody(json);
      expect(dailyActivity).toHaveLength(8);
      expect(dailyActivity[dailyActivity.length - 1]).toEqual({
        date: '2026-07-28',
        conversationCount: 10,
      });
      expect(dailyActivity[0]).toEqual({ date: '2026-07-21', conversationCount: 0 });
    });

    it('reports enrolled size from the class roster', async () => {
      const deps = createDeps(baseWorld(), {
        aggregateAgentAnalytics: jest.fn(async () => ({
          ...EMPTY_ANALYTICS_RAW,
          conversationCount: 1,
          activeStudents: 1,
          assistantMessageCount: 2,
          turnDistribution: [{ turns: 1, conversations: 1 }],
          studentDistribution: [{ conversations: 1, students: 1 }],
        })),
      });
      const handlers = createAdminUsageHandlers(deps);
      const { req, res, status, json } = createReqRes({
        query: { groupId: groupId.toString(), days: '30' },
      });

      await handlers.listAgentAnalytics(req, res);

      expect(status).toHaveBeenCalledWith(200);
      expect(analyticsBody(json).enrolledStudents).toBe(2);
      expect(analyticsBody(json).activeStudents).toBe(1);
    });

    it('falls back to the active count for enrolled when no class is selected', async () => {
      const deps = createDeps(baseWorld(), {
        aggregateAgentAnalytics: jest.fn(async () => populatedRaw),
      });
      const handlers = createAdminUsageHandlers(deps);
      const { req, res, json } = createReqRes();

      await handlers.listAgentAnalytics(req, res);

      expect(analyticsBody(json).enrolledStudents).toBe(4);
    });

    it('returns zeros rather than NaN when nothing happened', async () => {
      const deps = createDeps(baseWorld());
      const handlers = createAdminUsageHandlers(deps);
      const { req, res, status, json } = createReqRes();

      await handlers.listAgentAnalytics(req, res);

      expect(status).toHaveBeenCalledWith(200);
      const body = analyticsBody(json);
      expect(body.returnRate).toBe(0);
      expect(body.errorRate).toBe(0);
      expect(body.oneTurnShare).toBe(0);
      expect(body.medianTurns).toBe(0);
    });

    it('never aggregates agents outside the caller scope', async () => {
      const deps = createDeps(baseWorld());
      const handlers = createAdminUsageHandlers(deps);
      const { req, res } = createReqRes();

      await handlers.listAgentAnalytics(req, res);

      const scope = deps.aggregateAgentAnalytics.mock.calls[0][0] as { agentIds: string[] };
      expect(scope.agentIds).not.toContain('agent_gamma');
      expect([...scope.agentIds].sort()).toEqual(['agent_alpha', 'agent_beta', 'agent_delta']);
    });

    it('404s an unknown group without touching the aggregation', async () => {
      const deps = createDeps(baseWorld());
      const handlers = createAdminUsageHandlers(deps);
      const { req, res, status } = createReqRes({
        query: { groupId: new Types.ObjectId().toString() },
      });

      await handlers.listAgentAnalytics(req, res);

      expect(status).toHaveBeenCalledWith(404);
      expect(deps.aggregateAgentAnalytics).not.toHaveBeenCalled();
    });

    it('401s an unauthenticated caller', async () => {
      const deps = createDeps(baseWorld());
      const handlers = createAdminUsageHandlers(deps);
      const { req, res, status } = createReqRes({ user: undefined });

      await handlers.listAgentAnalytics(req, res);

      expect(status).toHaveBeenCalledWith(401);
    });

    it('400s a non-string groupId', async () => {
      const deps = createDeps(baseWorld());
      const handlers = createAdminUsageHandlers(deps);
      const { req, res, status } = createReqRes({
        query: { groupId: ['a', 'b'] as unknown as string },
      });

      await handlers.listAgentAnalytics(req, res);

      expect(status).toHaveBeenCalledWith(400);
    });

    it('500s when the aggregation throws, without leaking the error', async () => {
      const deps = createDeps(baseWorld(), {
        aggregateAgentAnalytics: jest.fn(async () => {
          throw new Error('pipeline exploded');
        }),
      });
      const handlers = createAdminUsageHandlers(deps);
      const { req, res, status, json } = createReqRes();

      await handlers.listAgentAnalytics(req, res);

      expect(status).toHaveBeenCalledWith(500);
      expect(errorBody(json).error).toBe('Failed to load analytics');
      expect(JSON.stringify(errorBody(json))).not.toContain('pipeline exploded');
    });
  });

  /* ================================================================ *
   * dashboard layout
   * ================================================================ */

  describe('weekly digest settings', () => {
    const FRIDAY_5_CENTRAL = { sendDay: 5, sendHour: 17, timezone: 'America/Chicago' };

    it('returns empty settings and the Friday 5 PM Central default to someone who never set it', async () => {
      const handlers = createAdminUsageHandlers(createDeps(baseWorld()));
      const { req, res, status, json } = createReqRes();

      await handlers.getWeeklyDigest(req, res);

      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith({ agentIds: [], emails: [], ...FRIDAY_5_CENTRAL });
    });

    it('returns a saved schedule', async () => {
      const handlers = createAdminUsageHandlers(createDeps(baseWorld()));
      const { req, res, json } = createReqRes({
        user: mockUser({
          _id: callerId,
          role: 'ADMIN',
          weeklyDigest: {
            agentIds: ['agent_alpha'],
            emails: ['me@illinois.edu'],
            sendDay: 1,
            sendHour: 8,
            timezone: 'America/New_York',
          },
        }),
      });

      await handlers.getWeeklyDigest(req, res);

      expect(json).toHaveBeenCalledWith({
        agentIds: ['agent_alpha'],
        emails: ['me@illinois.edu'],
        sendDay: 1,
        sendHour: 8,
        timezone: 'America/New_York',
      });
    });

    it('stamps when the schedule moves, so a time already past this week does not send at once', async () => {
      const deps = createDeps(baseWorld());
      const handlers = createAdminUsageHandlers(deps);
      const { req, res } = createReqRes({
        body: { agentIds: ['agent_alpha'], emails: ['me@illinois.edu'], sendDay: 1, sendHour: 8 },
        user: mockUser({
          _id: callerId,
          role: 'ADMIN',
          weeklyDigest: {
            agentIds: ['agent_alpha'],
            emails: ['me@illinois.edu'],
            lastSentAt: new Date('2026-11-13T23:00:00Z'),
          },
        }),
      });
      const before = Date.now();

      await handlers.updateWeeklyDigest(req, res);

      const [, settings, stampAt] = deps.saveWeeklyDigestSettings.mock.calls[0] as [
        string,
        object,
        Date,
      ];
      expect(settings).toMatchObject({ sendDay: 1, sendHour: 8, timezone: 'America/Chicago' });
      expect(stampAt.getTime()).toBeGreaterThanOrEqual(before);
    });

    it('rejects a day, hour or timezone that does not exist', async () => {
      const deps = createDeps(baseWorld());
      const handlers = createAdminUsageHandlers(deps);
      const { req, res, status } = createReqRes({
        body: { agentIds: [], emails: [], timezone: 'Mars/Olympus' },
      });

      await handlers.updateWeeklyDigest(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(deps.saveWeeklyDigestSettings).not.toHaveBeenCalled();
    });

    it('keeps only in-scope agents and Illinois addresses, and stamps lastSentAt on first save', async () => {
      const deps = createDeps(baseWorld());
      const handlers = createAdminUsageHandlers(deps);
      const { req, res, status, json } = createReqRes({
        body: {
          agentIds: ['agent_alpha', 'agent_gamma', 'agent_not_mine'],
          emails: ['ta@illinois.edu', 'x@gmail.com'],
        },
      });
      const before = Date.now();

      await handlers.updateWeeklyDigest(req, res);

      const saved = { agentIds: ['agent_alpha'], emails: ['ta@illinois.edu'], ...FRIDAY_5_CENTRAL };
      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith(saved);
      const [userId, settings, stampAt] = deps.saveWeeklyDigestSettings.mock.calls[0] as [
        string,
        object,
        Date,
      ];
      expect(userId).toBe(callerId.toString());
      expect(settings).toEqual(saved);
      expect(stampAt.getTime()).toBeGreaterThanOrEqual(before);
    });

    it('leaves the stamp to the sweep while the email is already on', async () => {
      const deps = createDeps(baseWorld());
      const handlers = createAdminUsageHandlers(deps);
      const { req, res } = createReqRes({
        body: { agentIds: ['agent_beta'], emails: ['ta@illinois.edu'] },
        user: mockUser({
          _id: callerId,
          role: 'ADMIN',
          weeklyDigest: {
            agentIds: ['agent_alpha'],
            emails: ['me@illinois.edu'],
            lastSentAt: new Date('2026-11-16T14:00:00Z'),
          },
        }),
      });

      await handlers.updateWeeklyDigest(req, res);

      expect(deps.saveWeeklyDigestSettings).toHaveBeenCalledWith(
        callerId.toString(),
        { agentIds: ['agent_beta'], emails: ['ta@illinois.edu'], ...FRIDAY_5_CENTRAL },
        undefined,
      );
    });

    it('stamps again when the email is turned back on, so it waits for the chosen time', async () => {
      const deps = createDeps(baseWorld());
      const handlers = createAdminUsageHandlers(deps);
      const { req, res } = createReqRes({
        body: { agentIds: ['agent_alpha'], emails: ['ta@illinois.edu'] },
        user: mockUser({
          _id: callerId,
          role: 'ADMIN',
          weeklyDigest: { agentIds: [], emails: [], lastSentAt: new Date('2026-11-16T14:00:00Z') },
        }),
      });
      const before = Date.now();

      await handlers.updateWeeklyDigest(req, res);

      const stampAt = deps.saveWeeklyDigestSettings.mock.calls[0][2] as Date;
      expect(stampAt.getTime()).toBeGreaterThanOrEqual(before);
    });

    it('rejects a malformed body without saving', async () => {
      const deps = createDeps(baseWorld());
      const handlers = createAdminUsageHandlers(deps);
      const { req, res, status } = createReqRes({ body: { agentIds: 'x' } });

      await handlers.updateWeeklyDigest(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(deps.saveWeeklyDigestSettings).not.toHaveBeenCalled();
    });
  });

  describe('dashboard layout', () => {
    it('returns an empty layout for a professor who has never customized', async () => {
      const deps = createDeps(baseWorld());
      const handlers = createAdminUsageHandlers(deps);
      const { req, res, status, json } = createReqRes();

      await handlers.getDashboardLayout(req, res);

      expect(status).toHaveBeenCalledWith(200);
      expect(json).toHaveBeenCalledWith({ panels: [] });
    });

    it('returns the stored layout, dropping ids this build no longer knows', async () => {
      const deps = createDeps(baseWorld());
      const handlers = createAdminUsageHandlers(deps);
      const { req, res, json } = createReqRes({
        user: mockUser({
          _id: callerId,
          role: 'ADMIN',
          dashboardPanels: [
            { id: 'signals', visible: false },
            { id: 'retired-panel', visible: true },
          ],
        }),
      });

      await handlers.getDashboardLayout(req, res);

      expect(json).toHaveBeenCalledWith({ panels: [{ id: 'signals', visible: false }] });
    });

    it('rejects a body whose panels is not an array', async () => {
      const deps = createDeps(baseWorld());
      const handlers = createAdminUsageHandlers(deps);
      const { req, res, status } = createReqRes({ body: { panels: 'kpi' } });

      await handlers.updateDashboardLayout(req, res);

      expect(status).toHaveBeenCalledWith(400);
      expect(deps.updateUser).not.toHaveBeenCalled();
    });

    it('saves a sanitized layout to the caller and nobody else', async () => {
      const deps = createDeps(baseWorld());
      const handlers = createAdminUsageHandlers(deps);
      const { req, res, status } = createReqRes({
        body: {
          userId: otherAuthorId.toString(),
          panels: [
            { id: 'depth', visible: false },
            { id: 'bogus', visible: true },
            { id: 'depth', visible: true },
          ],
        },
      });

      await handlers.updateDashboardLayout(req, res);

      expect(deps.updateUser).toHaveBeenCalledTimes(1);
      expect(deps.updateUser).toHaveBeenCalledWith(callerId.toString(), {
        dashboardPanels: [{ id: 'depth', visible: false }],
      });
      expect(status).toHaveBeenCalledWith(200);
    });

    it('answers 401 when there is no authenticated caller', async () => {
      const deps = createDeps(baseWorld());
      const handlers = createAdminUsageHandlers(deps);
      const { req, res, status } = createReqRes({ user: undefined, body: { panels: [] } });

      await handlers.updateDashboardLayout(req, res);

      expect(status).toHaveBeenCalledWith(401);
      expect(deps.updateUser).not.toHaveBeenCalled();
    });

    it('answers 500 when the write fails', async () => {
      const deps = createDeps(baseWorld(), {
        updateUser: jest.fn(async () => {
          throw new Error('mongo down');
        }),
      });
      const handlers = createAdminUsageHandlers(deps);
      const { req, res, status } = createReqRes({ body: { panels: [] } });

      await handlers.updateDashboardLayout(req, res);

      expect(status).toHaveBeenCalledWith(500);
    });
  });

  describe('collaborators and drafts endpoints', () => {
    const prof = mockUser({
      _id: callerId,
      role: 'USER',
      name: 'Prof',
      email: 'prof@illinois.edu',
    });
    const ta = mockUser({ _id: bobId, role: 'USER', name: 'Bob TA', email: 'bob@illinois.edu' });

    function world() {
      const prod = mockAgent({
        id: 'agent_prod',
        name: 'Case Coach',
        author: callerId,
        collaborators: [bobId.toString()],
        pendingCollaborators: ['invited@illinois.edu'],
        versions: [{}, {}] as IAgent['versions'],
      });
      const bobDraft = mockAgent({
        id: 'agent_prod_bob',
        name: 'Case Coach',
        author: bobId,
        draftOf: 'agent_prod',
        draftBase: 2,
        embed: { key: 'k1', audience: 'public' },
      });
      const anaDraft = mockAgent({
        id: 'agent_prod_ana',
        name: 'Case Coach',
        author: anaId,
        draftOf: 'agent_prod',
        draftBase: 1,
      });
      return { prod, bobDraft, anaDraft };
    }

    describe('testAgentModels', () => {
      const body = {
        agent_id: 'agent_prod',
        instructions: 'You coach BADM 350 students.',
        models: ['gpt-6-sol', 'gpt-6-luna'],
        questions: ['What is the late policy?', '  ', 'How is the case graded?'],
      };

      it('answers every question with both models and searches documents when there are two or more', async () => {
        const { prod } = world();
        prod.tool_resources = { context: { file_ids: ['f1', 'f2'] } };
        const deps = createDeps(baseWorld({ agents: [prod] }), {
          getFiles: jest.fn(async () => [
            { file_id: 'f1', filename: 'syllabus.pdf', embedded: true },
            { file_id: 'f2', filename: 'rubric.pdf', embedded: true },
          ]),
        });
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes({
          params: {},
          body,
          user: prof,
        });
        await handlers.testAgentModels(req, res);
        expect(status).toHaveBeenCalledWith(200);
        expect(deps.searchDocuments).toHaveBeenCalledTimes(2);
        expect(deps.searchDocuments).toHaveBeenCalledWith({
          userId: callerId.toString(),
          agentId: 'agent_prod',
          fileIds: ['f1', 'f2'],
          query: 'What is the late policy?',
        });
        expect(deps.askTestModel).toHaveBeenCalledTimes(4);
        const system = deps.askTestModel.mock.calls[0][0].system as string;
        expect(system).toContain('You coach BADM 350 students.');
        expect(system).toContain('Late work loses 10% a day.');
        const { results } = json.mock.calls[0][0];
        expect(results).toHaveLength(2);
        expect(results[1].question).toBe('How is the case graded?');
        expect(results[1].answers.map((answer: { model: string }) => answer.model)).toEqual([
          'gpt-6-sol',
          'gpt-6-luna',
        ]);
        expect(deps.setAgentMeta).not.toHaveBeenCalled();
        expect(deps.updateAgent).not.toHaveBeenCalled();
      });

      it('inlines a single document instead of searching it', async () => {
        const { prod } = world();
        prod.tool_resources = { context: { file_ids: ['f1'] } };
        const deps = createDeps(baseWorld({ agents: [prod] }), {
          getFiles: jest.fn(async () => [
            {
              file_id: 'f1',
              filename: 'syllabus.pdf',
              source: 'text',
              text: 'Office hours are Tuesdays.',
              embedded: true,
            },
          ]),
        });
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status } = createReqRes({ params: {}, body, user: prof });
        await handlers.testAgentModels(req, res);
        expect(status).toHaveBeenCalledWith(200);
        expect(deps.searchDocuments).not.toHaveBeenCalled();
        expect(deps.askTestModel.mock.calls[0][0].system).toContain('Office hours are Tuesdays.');
      });

      it('tests instructions alone for an agent that does not exist yet', async () => {
        const deps = createDeps(baseWorld({ agents: [] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status } = createReqRes({
          params: {},
          body: { ...body, agent_id: undefined },
          user: prof,
        });
        await handlers.testAgentModels(req, res);
        expect(status).toHaveBeenCalledWith(200);
        expect(deps.getFiles).not.toHaveBeenCalled();
        expect(deps.askTestModel.mock.calls[0][0].system).toBe('You coach BADM 350 students.');
      });

      it('404s for an agent outside the caller scope', async () => {
        const { prod } = world();
        const deps = createDeps(baseWorld({ agents: [prod] }));
        const handlers = createAdminUsageHandlers(deps);
        const stranger = mockUser({ _id: new Types.ObjectId(), role: 'USER', name: 'Other Prof' });
        const { req, res, status } = createReqRes({ params: {}, body, user: stranger });
        await handlers.testAgentModels(req, res);
        expect(status).toHaveBeenCalledWith(404);
        expect(deps.askTestModel).not.toHaveBeenCalled();
      });

      it('runs each side on its own provider', async () => {
        const deps = createDeps(baseWorld({ agents: [] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes({
          params: {},
          body: {
            ...body,
            agent_id: undefined,
            models: ['gpt-6-luna', 'claude-sonnet-5-5'],
            providers: ['Azure OpenAI', 'anthropic'],
            questions: ['What is the late policy?'],
          },
          user: prof,
        });
        await handlers.testAgentModels(req, res);
        expect(status).toHaveBeenCalledWith(200);
        const providers = deps.askTestModel.mock.calls.map(
          ([call]: [{ endpoint: { provider: string } }]) => call.endpoint.provider,
        );
        expect(providers).toEqual(['Azure OpenAI', 'anthropic']);
        expect(json.mock.calls[0][0].results[0].answers).toHaveLength(2);
      });

      it('offers the Gies course model to admins only', async () => {
        const gies = {
          ...body,
          agent_id: undefined,
          models: ['gpt-6-luna', 'tinker://gies'],
          providers: ['Azure OpenAI', 'GiesChat Course Agent'],
        };
        const deps = createDeps(baseWorld({ agents: [] }));
        const handlers = createAdminUsageHandlers(deps);
        const refused = createReqRes({ params: {}, body: gies, user: prof });
        await handlers.testAgentModels(refused.req, refused.res);
        expect(refused.status).toHaveBeenCalledWith(400);
        expect(deps.askTestModel).not.toHaveBeenCalled();

        deps.isAgentAdmin.mockResolvedValue(true);
        const allowed = createReqRes({ params: {}, body: gies, user: prof });
        await handlers.testAgentModels(allowed.req, allowed.res);
        expect(allowed.status).toHaveBeenCalledWith(200);
      });

      it.each([
        ['the same model twice', { models: ['gpt-6-sol', 'gpt-6-sol'] }],
        [
          'a model on the wrong provider',
          {
            models: ['gpt-6-sol', 'claude-sonnet-5-5'],
            providers: ['Azure OpenAI', 'Azure OpenAI'],
          },
        ],
        ['a model that is not configured', { models: ['gpt-6-sol', 'gpt-9'] }],
        ['no questions', { questions: ['   '] }],
        ['more than five questions', { questions: ['1', '2', '3', '4', '5', '6'] }],
      ])('rejects %s before calling any model', async (_label, patch) => {
        const deps = createDeps(baseWorld({ agents: [] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status } = createReqRes({
          params: {},
          body: { ...body, ...patch },
          user: prof,
        });
        await handlers.testAgentModels(req, res);
        expect(status).toHaveBeenCalledWith(400);
        expect(deps.askTestModel).not.toHaveBeenCalled();
      });
    });

    describe('websites', () => {
      const URL_A = 'https://badm350.web.illinois.edu/schedule/';
      const crawl = {
        url: URL_A,
        pages: [{ url: URL_A, title: 'Schedule', text: 'Week 5', words: 2, cleaned: false }],
        skipped: [{ url: 'https://youtube.com/', reason: 'offsite' as const }],
      };

      it('Test returns cleaned pages and skipped links and stores nothing', async () => {
        const deps = createDeps(baseWorld(), {
          crawlWebsite: jest.fn(async () => crawl),
          cleanWebsitePages: jest.fn(async (pages: { text: string }[]) =>
            pages.map((p) => ({ ...p, text: '## Schedule', cleaned: true })),
          ),
        });
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes({ body: { url: URL_A }, user: prof });

        await handlers.previewWebsite(req, res);

        expect(status).toHaveBeenCalledWith(200);
        expect(json).toHaveBeenCalledWith({
          url: URL_A,
          pages: [expect.objectContaining({ text: '## Schedule', cleaned: true })],
          skipped: crawl.skipped,
        });
        expect(deps.replaceWebsiteCopy).not.toHaveBeenCalled();
      });

      it('Test rejects a missing or private address with a code', async () => {
        const deps = createDeps(baseWorld(), {
          crawlWebsite: jest.fn(async () => {
            throw new WebsiteError('blocked');
          }),
        });
        const handlers = createAdminUsageHandlers(deps);
        const missing = createReqRes({ body: {}, user: prof });
        const blocked = createReqRes({ body: { url: 'http://10.0.0.5/' }, user: prof });

        await handlers.previewWebsite(missing.req, missing.res);
        await handlers.previewWebsite(blocked.req, blocked.res);

        expect(missing.status).toHaveBeenCalledWith(400);
        expect(missing.json).toHaveBeenCalledWith({ error: 'invalid_url' });
        expect(blocked.status).toHaveBeenCalledWith(400);
        expect(blocked.json).toHaveBeenCalledWith({ error: 'blocked' });
      });

      it('Add refuses an agent outside the caller scope before crawling', async () => {
        const { prod } = world();
        prod.author = otherAuthorId;
        const deps = createDeps(baseWorld({ agents: [prod] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status } = createReqRes({
          params: { agent_id: 'agent_prod' },
          body: { url: URL_A },
          user: prof,
        });

        await handlers.saveAgentWebsite(req, res);

        expect(status).toHaveBeenCalledWith(404);
        expect(deps.crawlWebsite).not.toHaveBeenCalled();
      });

      it('Add refuses a collaborator writing to the production agent', async () => {
        const { prod } = world();
        const deps = createDeps(baseWorld({ agents: [prod] }), {
          crawlWebsite: jest.fn(async () => crawl),
        });
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status } = createReqRes({
          params: { agent_id: 'agent_prod' },
          body: { url: URL_A },
          user: ta,
        });

        await handlers.saveAgentWebsite(req, res);

        expect(status).toHaveBeenCalledWith(403);
        expect(deps.crawlWebsite).not.toHaveBeenCalled();
        expect(deps.replaceWebsiteCopy).not.toHaveBeenCalled();
      });

      it('Add refuses a site with no readable pages and stores nothing', async () => {
        const { prod } = world();
        const deps = createDeps(baseWorld({ agents: [prod] }), {
          crawlWebsite: jest.fn(async () => ({ ...crawl, pages: [] })),
        });
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes({
          params: { agent_id: 'agent_prod' },
          body: { url: URL_A },
          user: prof,
        });

        await handlers.saveAgentWebsite(req, res);

        expect(status).toHaveBeenCalledWith(422);
        expect(json).toHaveBeenCalledWith({ error: 'empty', skipped: crawl.skipped });
        expect(deps.replaceWebsiteCopy).not.toHaveBeenCalled();
      });

      it("Add replaces the agent's older copies of the same address", async () => {
        const { prod } = world();
        prod.tool_resources = { context: { file_ids: ['syllabus', 'old_copy'] } };
        const oldCopy = { file_id: 'old_copy', metadata: { sourceUrl: URL_A } };
        const deps = createDeps(baseWorld({ agents: [prod] }), {
          crawlWebsite: jest.fn(async () => crawl),
          getFiles: jest.fn(async () => [oldCopy]),
        });
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes({
          params: { agent_id: 'agent_prod' },
          body: { url: URL_A },
          user: prof,
        });

        await handlers.saveAgentWebsite(req, res);

        expect(deps.getFiles).toHaveBeenCalledWith(
          { file_id: { $in: ['syllabus', 'old_copy'] }, 'metadata.sourceUrl': URL_A },
          null,
          { text: 0 },
        );
        expect(deps.replaceWebsiteCopy).toHaveBeenCalledWith({
          userId: callerId.toString(),
          agentId: 'agent_prod',
          crawl,
          previous: [oldCopy],
        });
        expect(status).toHaveBeenCalledWith(200);
        expect(json).toHaveBeenCalledWith({
          website: { file_id: 'site_copy', url: URL_A, pages: 1, checkedAt: NOW.toISOString() },
        });
      });
    });

    describe('updateAgentCollaborators', () => {
      it('lets the author replace the list with known users, never itself', async () => {
        const { prod } = world();
        const deps = createDeps(baseWorld({ agents: [prod], users: [bob, ana, zed] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes({
          params: { agent_id: 'agent_prod' },
          body: { userIds: [anaId.toString(), callerId.toString(), 'not-an-object-id'] },
          user: prof,
        });
        await handlers.updateAgentCollaborators(req, res);
        expect(status).toHaveBeenCalledWith(200);
        expect(deps.setAgentMeta).toHaveBeenCalledWith('agent_prod', {
          collaborators: [anaId.toString()],
          pendingCollaborators: [],
          coAdmins: [],
          pendingCoAdmins: [],
          coOwners: [],
          pendingCoOwners: [],
        });
        expect(json.mock.calls[0][0]).toEqual({
          owners: [{ id: callerId.toString(), name: 'Prof', email: 'prof@illinois.edu' }],
          pendingOwners: [],
          collaborators: [{ id: anaId.toString(), name: 'Ana Member', email: 'ana@illinois.edu' }],
          pending: [],
          coAdmins: [],
          pendingCoAdmins: [],
          invited: ['ana@illinois.edu'],
          roleChanged: [],
        });
        expect(deps.sendCollaboratorInvite).toHaveBeenCalledTimes(1);
        expect(deps.sendCollaboratorInvite).toHaveBeenCalledWith({
          email: 'ana@illinois.edu',
          agentName: 'Case Coach',
          inviterName: 'Prof',
          role: 'collaborator',
        });
      });

      it('does not re-email someone who was already a collaborator', async () => {
        const { prod } = world();
        prod.collaborators = [anaId.toString()];
        const deps = createDeps(baseWorld({ agents: [prod], users: [bob, ana] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes({
          params: { agent_id: 'agent_prod' },
          body: { userIds: [anaId.toString()] },
          user: prof,
        });
        await handlers.updateAgentCollaborators(req, res);
        expect(deps.sendCollaboratorInvite).not.toHaveBeenCalled();
        expect(json.mock.calls[0][0]).toMatchObject({ invited: [] });
      });

      it('refuses a collaborator or editor', async () => {
        const { prod } = world();
        const deps = createDeps(baseWorld({ agents: [prod], users: [bob] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status } = createReqRes({
          params: { agent_id: 'agent_prod' },
          body: { userIds: [] },
          user: ta,
        });
        await handlers.updateAgentCollaborators(req, res);
        expect(status).toHaveBeenCalledWith(403);
        expect(deps.setAgentMeta).not.toHaveBeenCalled();
      });

      it('invites an unknown Illinois address, emails it once, and keeps it pending', async () => {
        const { prod } = world();
        const deps = createDeps(baseWorld({ agents: [prod], users: [bob, ana] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes({
          params: { agent_id: 'agent_prod' },
          body: { userIds: [], emails: ['  JOkafor@illinois.edu ', 'jokafor@illinois.edu'] },
          user: prof,
        });
        await handlers.updateAgentCollaborators(req, res);
        expect(deps.setAgentMeta).toHaveBeenCalledWith('agent_prod', {
          collaborators: [],
          pendingCollaborators: ['jokafor@illinois.edu'],
          coAdmins: [],
          pendingCoAdmins: [],
          coOwners: [],
          pendingCoOwners: [],
        });
        expect(deps.sendCollaboratorInvite).toHaveBeenCalledTimes(1);
        expect(deps.sendCollaboratorInvite).toHaveBeenCalledWith({
          email: 'jokafor@illinois.edu',
          agentName: 'Case Coach',
          inviterName: 'Prof',
          role: 'collaborator',
        });
        expect(json.mock.calls[0][0]).toMatchObject({
          pending: ['jokafor@illinois.edu'],
          invited: ['jokafor@illinois.edu'],
        });
      });

      it('adds an invited address that already has an account and still emails it', async () => {
        const { prod } = world();
        const deps = createDeps(baseWorld({ agents: [prod], users: [bob, ana] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes({
          params: { agent_id: 'agent_prod' },
          body: { userIds: [], emails: ['ANA@illinois.edu'] },
          user: prof,
        });
        await handlers.updateAgentCollaborators(req, res);
        expect(deps.setAgentMeta).toHaveBeenCalledWith('agent_prod', {
          collaborators: [anaId.toString()],
          pendingCollaborators: [],
          coAdmins: [],
          pendingCoAdmins: [],
          coOwners: [],
          pendingCoOwners: [],
        });
        expect(deps.sendCollaboratorInvite).toHaveBeenCalledTimes(1);
        expect(deps.sendCollaboratorInvite).toHaveBeenCalledWith(
          expect.objectContaining({ email: 'ana@illinois.edu' }),
        );
        expect(json.mock.calls[0][0]).toMatchObject({
          collaborators: [{ id: anaId.toString(), name: 'Ana Member' }],
          pending: [],
          invited: ['ana@illinois.edu'],
        });
      });

      it('drops non-Illinois addresses and does not re-email an address already pending', async () => {
        const { prod } = world();
        prod.pendingCollaborators = ['jokafor@illinois.edu'];
        const deps = createDeps(baseWorld({ agents: [prod], users: [bob] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes({
          params: { agent_id: 'agent_prod' },
          body: {
            userIds: [],
            emails: ['jokafor@illinois.edu', 'someone@gmail.com', 'not-an-email'],
          },
          user: prof,
        });
        await handlers.updateAgentCollaborators(req, res);
        expect(deps.setAgentMeta).toHaveBeenCalledWith('agent_prod', {
          collaborators: [],
          pendingCollaborators: ['jokafor@illinois.edu'],
          coAdmins: [],
          pendingCoAdmins: [],
          coOwners: [],
          pendingCoOwners: [],
        });
        expect(deps.sendCollaboratorInvite).not.toHaveBeenCalled();
        expect(json.mock.calls[0][0]).toMatchObject({ invited: [] });
      });

      it('still saves when the invite email fails', async () => {
        const { prod } = world();
        const deps = createDeps(baseWorld({ agents: [prod], users: [bob] }), {
          sendCollaboratorInvite: jest.fn(async () => {
            throw new Error('no mail provider');
          }),
        });
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status } = createReqRes({
          params: { agent_id: 'agent_prod' },
          body: { userIds: [], emails: ['jokafor@illinois.edu'] },
          user: prof,
        });
        await handlers.updateAgentCollaborators(req, res);
        expect(status).toHaveBeenCalledWith(200);
        expect(deps.setAgentMeta).toHaveBeenCalledWith('agent_prod', {
          collaborators: [],
          pendingCollaborators: ['jokafor@illinois.edu'],
          coAdmins: [],
          pendingCoAdmins: [],
          coOwners: [],
          pendingCoOwners: [],
        });
      });

      it('rejects a body without a userIds array', async () => {
        const { prod } = world();
        const handlers = createAdminUsageHandlers(createDeps(baseWorld({ agents: [prod] })));
        const { req, res, status } = createReqRes({
          params: { agent_id: 'agent_prod' },
          body: { userIds: 'bob' },
          user: prof,
        });
        await handlers.updateAgentCollaborators(req, res);
        expect(status).toHaveBeenCalledWith(400);
      });
    });

    describe('listAgentDrafts', () => {
      it('gives the author every unposted draft with its owner and test key', async () => {
        const { prod, bobDraft, anaDraft } = world();
        const deps = createDeps(
          baseWorld({ agents: [prod, bobDraft, anaDraft], users: [bob, ana] }),
        );
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes({ params: { agent_id: 'agent_prod' }, user: prof });
        await handlers.listAgentDrafts(req, res);
        const body = json.mock.calls[0][0] as {
          version: number;
          collaborators: { id: string }[];
          pending: string[];
          drafts: {
            draft_id: string;
            mine: boolean;
            embed: { key: string } | null;
            owner: { name: string };
          }[];
        };
        expect(body.version).toBe(2);
        expect(body.collaborators.map((user) => user.id)).toEqual([bobId.toString()]);
        expect(body.pending).toEqual(['invited@illinois.edu']);
        expect(body.drafts.map((draft) => draft.draft_id).sort()).toEqual([
          'agent_prod_ana',
          'agent_prod_bob',
        ]);
        const bobs = body.drafts.find((draft) => draft.draft_id === 'agent_prod_bob');
        expect(bobs).toMatchObject({
          mine: false,
          owner: { name: 'Bob Member' },
          embed: { key: 'k1' },
        });
      });

      it('gives a collaborator only their own draft and no collaborator list', async () => {
        const { prod, bobDraft, anaDraft } = world();
        const deps = createDeps(
          baseWorld({ agents: [prod, bobDraft, anaDraft], users: [bob, ana] }),
        );
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes({ params: { agent_id: 'agent_prod' }, user: ta });
        await handlers.listAgentDrafts(req, res);
        const body = json.mock.calls[0][0] as {
          collaborators: unknown[];
          pending: string[];
          drafts: { draft_id: string; mine: boolean }[];
        };
        expect(body.collaborators).toEqual([]);
        expect(body.pending).toEqual([]);
        expect(body.drafts).toEqual([
          expect.objectContaining({ draft_id: 'agent_prod_bob', mine: true }),
        ]);
      });

      it('404s for an agent outside the caller scope', async () => {
        const { prod } = world();
        const handlers = createAdminUsageHandlers(createDeps(baseWorld({ agents: [prod] })));
        const { req, res, status } = createReqRes({
          params: { agent_id: 'agent_prod' },
          user: zed,
        });
        await handlers.listAgentDrafts(req, res);
        expect(status).toHaveBeenCalledWith(404);
      });
    });

    describe('openAgentDraft', () => {
      it('clones production into a draft the collaborator owns, and grants the author a view', async () => {
        const { prod } = world();
        prod.instructions = 'Be Socratic.';
        prod.tool_resources = { context: { file_ids: ['file_1'] } };
        prod.embed = { key: 'prodkey', audience: 'public' };
        const deps = createDeps(baseWorld({ agents: [prod], users: [bob] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes({
          params: { agent_id: 'agent_prod' },
          user: ta,
        });
        await handlers.openAgentDraft(req, res);
        expect(status).toHaveBeenCalledWith(200);
        expect(json.mock.calls[0][0]).toEqual({ draft_id: 'agent_new_draft', created: true });
        const [data] = deps.createAgent.mock.calls[0] as [Partial<IAgent>];
        expect(data).toMatchObject({
          id: 'agent_new_draft',
          author: bobId.toString(),
          draftOf: 'agent_prod',
          draftBase: 2,
          createdVia: 'dashboard',
          instructions: 'Be Socratic.',
          tool_resources: { context: { file_ids: ['file_1'] } },
        });
        expect(data).not.toHaveProperty('embed');
        expect(data).not.toHaveProperty('collaborators');
        expect(data).not.toHaveProperty('versions');
        expect(deps.grantAgentAccess).toHaveBeenCalledWith(
          expect.objectContaining({ userId: bobId.toString(), role: 'owner' }),
        );
        expect(deps.grantAgentAccess).toHaveBeenCalledWith(
          expect.objectContaining({ userId: callerId.toString(), role: 'viewer' }),
        );
      });

      it('gives the draft its own copies of searched documents', async () => {
        const { prod } = world();
        prod.tool_resources = { context: { file_ids: ['file_1', 'file_2'] } };
        const deps = createDeps(baseWorld({ agents: [prod], users: [bob] }), {
          getFiles: jest.fn(async () => [
            { file_id: 'file_1', filename: 'rubric.pdf', text: 'r', embedded: true },
            { file_id: 'file_2', filename: 'notes.txt', text: 'n', embedded: false },
          ]),
        });
        const handlers = createAdminUsageHandlers(deps);
        const { req, res } = createReqRes({ params: { agent_id: 'agent_prod' }, user: ta });
        await handlers.openAgentDraft(req, res);
        expect(deps.copyDocuments).toHaveBeenCalledWith(
          expect.objectContaining({ agentId: 'agent_new_draft' }),
        );
        const [data] = deps.createAgent.mock.calls[0] as [Partial<IAgent>];
        expect(data.tool_resources).toEqual({ context: { file_ids: ['file_1_copy', 'file_2'] } });
      });

      it('returns the existing open draft instead of cloning again', async () => {
        const { prod, bobDraft } = world();
        const deps = createDeps(baseWorld({ agents: [prod, bobDraft], users: [bob] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes({ params: { agent_id: 'agent_prod' }, user: ta });
        await handlers.openAgentDraft(req, res);
        expect(json.mock.calls[0][0]).toEqual({ draft_id: 'agent_prod_bob', created: false });
        expect(deps.createAgent).not.toHaveBeenCalled();
      });

      it('refuses someone outside the scope', async () => {
        const { prod } = world();
        const deps = createDeps(baseWorld({ agents: [prod] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status } = createReqRes({
          params: { agent_id: 'agent_prod' },
          user: zed,
        });
        await handlers.openAgentDraft(req, res);
        expect(status).toHaveBeenCalledWith(404);
        expect(deps.createAgent).not.toHaveBeenCalled();
      });
    });

    describe('co-admins', () => {
      const coId = new Types.ObjectId();
      const cora = mockUser({
        _id: coId,
        role: 'USER',
        name: 'Cora Admin',
        email: 'cora@illinois.edu',
      });

      it('makes a known user a co-admin: edit on production, view on open drafts, invite with the role', async () => {
        const { prod, bobDraft } = world();
        const deps = createDeps(baseWorld({ agents: [prod, bobDraft], users: [bob, cora] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes({
          params: { agent_id: 'agent_prod' },
          body: { userIds: [bobId.toString()], coAdminIds: [coId.toString()] },
          user: prof,
        });
        await handlers.updateAgentCollaborators(req, res);
        expect(status).toHaveBeenCalledWith(200);
        expect(deps.setAgentMeta).toHaveBeenCalledWith('agent_prod', {
          collaborators: [bobId.toString()],
          pendingCollaborators: [],
          coAdmins: [coId.toString()],
          pendingCoAdmins: [],
          coOwners: [],
          pendingCoOwners: [],
        });
        expect(deps.grantAgentAccess).toHaveBeenCalledWith(
          expect.objectContaining({ userId: coId.toString(), agentDbId: prod._id, role: 'editor' }),
        );
        expect(deps.grantAgentAccess).toHaveBeenCalledWith(
          expect.objectContaining({
            userId: coId.toString(),
            agentDbId: bobDraft._id,
            role: 'viewer',
          }),
        );
        expect(deps.sendCollaboratorInvite).toHaveBeenCalledWith({
          email: 'cora@illinois.edu',
          agentName: 'Case Coach',
          inviterName: 'Prof',
          role: 'coAdmin',
        });
        expect(json.mock.calls[0][0]).toMatchObject({
          coAdmins: [{ id: coId.toString(), name: 'Cora Admin' }],
          invited: ['cora@illinois.edu'],
          roleChanged: [],
        });
      });

      it('demoting a co-admin revokes their access and emails the role change, not an invite', async () => {
        const { prod, bobDraft } = world();
        prod.coAdmins = [coId.toString()];
        const deps = createDeps(baseWorld({ agents: [prod, bobDraft], users: [bob, cora] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes({
          params: { agent_id: 'agent_prod' },
          body: { userIds: [bobId.toString(), coId.toString()], coAdminIds: [] },
          user: prof,
        });
        await handlers.updateAgentCollaborators(req, res);
        expect(deps.revokeAgentAccess).toHaveBeenCalledWith({
          userId: coId.toString(),
          agentDbId: prod._id,
        });
        expect(deps.revokeAgentAccess).toHaveBeenCalledWith({
          userId: coId.toString(),
          agentDbId: bobDraft._id,
        });
        expect(deps.grantAgentAccess).not.toHaveBeenCalled();
        expect(deps.sendCollaboratorInvite).not.toHaveBeenCalled();
        expect(deps.sendRoleChange).toHaveBeenCalledWith({
          email: 'cora@illinois.edu',
          agentName: 'Case Coach',
          inviterName: 'Prof',
          role: 'collaborator',
        });
        expect(json.mock.calls[0][0]).toMatchObject({ roleChanged: ['cora@illinois.edu'] });
      });

      it('tells a collaborator promoted to co-admin', async () => {
        const { prod } = world();
        prod.collaborators = [coId.toString()];
        const deps = createDeps(baseWorld({ agents: [prod], users: [bob, cora] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res } = createReqRes({
          params: { agent_id: 'agent_prod' },
          body: { userIds: [], coAdminIds: [coId.toString()] },
          user: prof,
        });
        await handlers.updateAgentCollaborators(req, res);
        expect(deps.sendRoleChange).toHaveBeenCalledTimes(1);
      });

      it('promoting an invited address keeps it pending as a co-admin and tells them', async () => {
        const { prod } = world();
        const deps = createDeps(baseWorld({ agents: [prod], users: [bob] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res } = createReqRes({
          params: { agent_id: 'agent_prod' },
          body: {
            userIds: [bobId.toString()],
            coAdminEmails: ['invited@illinois.edu'],
            emails: ['invited@illinois.edu'],
          },
          user: prof,
        });
        await handlers.updateAgentCollaborators(req, res);
        expect(deps.setAgentMeta).toHaveBeenCalledWith('agent_prod', {
          collaborators: [bobId.toString()],
          pendingCollaborators: [],
          coAdmins: [],
          pendingCoAdmins: ['invited@illinois.edu'],
          coOwners: [],
          pendingCoOwners: [],
        });
        expect(deps.grantAgentAccess).not.toHaveBeenCalled();
        expect(deps.sendRoleChange).toHaveBeenCalledWith(
          expect.objectContaining({ email: 'invited@illinois.edu', role: 'coAdmin' }),
        );
        expect(deps.sendCollaboratorInvite).not.toHaveBeenCalled();
      });

      it('a co-admin cannot change roles', async () => {
        const { prod } = world();
        prod.coAdmins = [coId.toString()];
        const deps = createDeps(baseWorld({ agents: [prod], users: [bob, cora] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status } = createReqRes({
          params: { agent_id: 'agent_prod' },
          body: { userIds: [], coAdminIds: [coId.toString()] },
          user: cora,
        });
        await handlers.updateAgentCollaborators(req, res);
        expect(status).toHaveBeenCalledWith(403);
        expect(deps.setAgentMeta).not.toHaveBeenCalled();
      });

      it('lists the agent for a co-admin, flagged as such and not as a collaborator', async () => {
        const { prod } = world();
        prod.coAdmins = [coId.toString()];
        const deps = createDeps(baseWorld({ agents: [prod], users: [bob, cora] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes({ user: cora });
        await handlers.listAgentUsage(req, res);
        expect(agentBody(json).agents[0]).toMatchObject({
          agent_id: 'agent_prod',
          isAuthor: false,
          isCoAdmin: true,
          isCollaborator: false,
          draftCount: 0,
        });
      });

      it('shows a co-admin every open draft but never the people lists', async () => {
        const { prod, bobDraft, anaDraft } = world();
        prod.coAdmins = [coId.toString()];
        const deps = createDeps(
          baseWorld({ agents: [prod, bobDraft, anaDraft], users: [bob, ana, cora] }),
        );
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes({
          params: { agent_id: 'agent_prod' },
          user: cora,
        });
        await handlers.listAgentDrafts(req, res);
        const body = json.mock.calls[0][0] as {
          collaborators: unknown[];
          coAdmins: unknown[];
          pending: string[];
          drafts: { draft_id: string }[];
        };
        expect(body.drafts.map((draft) => draft.draft_id).sort()).toEqual([
          'agent_prod_ana',
          'agent_prod_bob',
        ]);
        expect(body.collaborators).toEqual([]);
        expect(body.coAdmins).toEqual([]);
        expect(body.pending).toEqual([]);
      });

      it('gives the author the co-admin lists', async () => {
        const { prod } = world();
        prod.coAdmins = [coId.toString()];
        prod.pendingCoAdmins = ['later@illinois.edu'];
        const deps = createDeps(baseWorld({ agents: [prod], users: [bob, cora] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, json } = createReqRes({ params: { agent_id: 'agent_prod' }, user: prof });
        await handlers.listAgentDrafts(req, res);
        expect(json.mock.calls[0][0]).toMatchObject({
          coAdmins: [{ id: coId.toString(), name: 'Cora Admin' }],
          pendingCoAdmins: ['later@illinois.edu'],
        });
      });

      it('lets a co-admin post a draft', async () => {
        const { prod, bobDraft } = world();
        prod.coAdmins = [coId.toString()];
        const deps = createDeps(baseWorld({ agents: [prod, bobDraft], users: [bob, cora] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status } = createReqRes({
          params: { agent_id: 'agent_prod', draft_id: 'agent_prod_bob' },
          user: cora,
        });
        await handlers.postAgentDraft(req, res);
        expect(status).toHaveBeenCalledWith(200);
        expect(deps.updateAgent).toHaveBeenCalledWith(
          { id: 'agent_prod' },
          expect.anything(),
          expect.objectContaining({ updatingUserId: coId.toString() }),
        );
      });

      it('grants co-admins a view of a newly opened draft', async () => {
        const { prod } = world();
        prod.coAdmins = [coId.toString()];
        const deps = createDeps(baseWorld({ agents: [prod], users: [bob, cora] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res } = createReqRes({ params: { agent_id: 'agent_prod' }, user: ta });
        await handlers.openAgentDraft(req, res);
        expect(deps.grantAgentAccess).toHaveBeenCalledWith(
          expect.objectContaining({ userId: coId.toString(), role: 'viewer' }),
        );
      });
    });

    describe('owners', () => {
      const ownId = new Types.ObjectId();
      const olive = mockUser({
        _id: ownId,
        role: 'USER',
        name: 'Olive Owner',
        email: 'olive@illinois.edu',
      });
      const guestId = new Types.ObjectId();
      const guest = mockUser({ _id: guestId, name: 'Guest', email: 'guest-1@gieschat.local' });
      const people = [prof, bob, ana, olive, guest];
      const ids = (mock: jest.Mock) => mock.mock.calls.map(([call]) => call);

      it('makes a known user an owner: the owner rows on production, view on open drafts, an invite', async () => {
        const { prod, bobDraft } = world();
        const deps = createDeps(baseWorld({ agents: [prod, bobDraft], users: people }));
        const { req, res, status, json } = createReqRes({
          params: { agent_id: 'agent_prod' },
          body: { userIds: [bobId.toString()], ownerIds: [ownId.toString()] },
          user: prof,
        });
        await createAdminUsageHandlers(deps).updateAgentCollaborators(req, res);
        expect(status).toHaveBeenCalledWith(200);
        expect(deps.setAgentMeta).toHaveBeenCalledWith(
          'agent_prod',
          expect.objectContaining({
            coOwners: [ownId.toString()],
            collaborators: [bobId.toString()],
          }),
        );
        expect(deps.setAgentMeta.mock.calls[0][1]).not.toHaveProperty('author');
        expect(ids(deps.grantAgentAccess)).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              userId: ownId.toString(),
              agentDbId: prod._id,
              role: 'owner',
            }),
            expect.objectContaining({
              userId: ownId.toString(),
              agentDbId: bobDraft._id,
              role: 'viewer',
            }),
          ]),
        );
        expect(deps.sendCollaboratorInvite).toHaveBeenCalledWith(
          expect.objectContaining({ email: 'olive@illinois.edu', role: 'owner' }),
        );
        expect(json.mock.calls[0][0].owners.map((ref: { id: string }) => ref.id)).toEqual([
          callerId.toString(),
          ownId.toString(),
        ]);
      });

      it('gives a co-owner every owner power on the dashboard row', async () => {
        const { prod } = world();
        prod.author = otherAuthorId;
        prod.coOwners = [callerId.toString()];
        prod.createdVia = 'dashboard';
        const deps = createDeps(baseWorld({ agents: [prod], users: people }));
        const { req, res, json } = createReqRes({ user: prof });
        await createAdminUsageHandlers(deps).listAgentUsage(req, res);
        expect(json.mock.calls[0][0].agents).toEqual([
          expect.objectContaining({ agent_id: 'agent_prod', isAuthor: true, canDelete: true }),
        ]);
      });

      it('lets a co-owner step the author down: the author slot moves and the old author keeps edit only', async () => {
        const { prod, bobDraft } = world();
        prod.author = ownId;
        prod.coOwners = [callerId.toString()];
        const deps = createDeps(baseWorld({ agents: [prod, bobDraft], users: people }));
        const { req, res, status } = createReqRes({
          params: { agent_id: 'agent_prod' },
          body: { userIds: [], ownerIds: [], coAdminIds: [ownId.toString()] },
          user: prof,
        });
        await createAdminUsageHandlers(deps).updateAgentCollaborators(req, res);
        expect(status).toHaveBeenCalledWith(200);
        const meta = deps.setAgentMeta.mock.calls[0][1];
        expect(String(meta.author)).toBe(callerId.toString());
        expect(meta).toMatchObject({ coOwners: [], coAdmins: [ownId.toString()] });
        expect(deps.revokeAgentAccess).toHaveBeenCalledWith({
          userId: ownId.toString(),
          agentDbId: prod._id,
        });
        expect(deps.grantAgentAccess).toHaveBeenCalledWith(
          expect.objectContaining({
            userId: ownId.toString(),
            agentDbId: prod._id,
            role: 'editor',
          }),
        );
        expect(deps.revokeAgentAccess.mock.invocationCallOrder[0]).toBeLessThan(
          deps.grantAgentAccess.mock.invocationCallOrder.at(-1) ?? 0,
        );
        expect(deps.releaseAppKeyAgent).toHaveBeenCalledWith(ownId.toString(), 'agent_prod');
        expect(deps.sendRoleChange).toHaveBeenCalledWith(
          expect.objectContaining({ email: 'olive@illinois.edu', role: 'coAdmin' }),
        );
      });

      it('keeps owners as they are when an older tab sends no owner list', async () => {
        const { prod } = world();
        prod.coOwners = [ownId.toString()];
        const deps = createDeps(baseWorld({ agents: [prod], users: people }));
        const { req, res, status } = createReqRes({
          params: { agent_id: 'agent_prod' },
          body: { userIds: [bobId.toString()] },
          user: prof,
        });
        await createAdminUsageHandlers(deps).updateAgentCollaborators(req, res);
        expect(status).toHaveBeenCalledWith(200);
        expect(deps.setAgentMeta).toHaveBeenCalledWith(
          'agent_prod',
          expect.objectContaining({ coOwners: [ownId.toString()] }),
        );
        expect(deps.revokeAgentAccess).not.toHaveBeenCalled();
      });

      it('refuses a save that leaves the agent with no owner', async () => {
        const { prod } = world();
        const deps = createDeps(baseWorld({ agents: [prod], users: people }));
        deps.isAgentAdmin.mockResolvedValue(true);
        const { req, res, status } = createReqRes({
          params: { agent_id: 'agent_prod' },
          body: { userIds: [callerId.toString()], ownerIds: [] },
          user: ta,
        });
        await createAdminUsageHandlers(deps).updateAgentCollaborators(req, res);
        expect(status).toHaveBeenCalledWith(400);
        expect(deps.setAgentMeta).not.toHaveBeenCalled();
        expect(deps.revokeAgentAccess).not.toHaveBeenCalled();
      });

      it('refuses to make an account without an Illinois address an owner', async () => {
        const { prod } = world();
        const deps = createDeps(baseWorld({ agents: [prod], users: people }));
        const { req, res, status } = createReqRes({
          params: { agent_id: 'agent_prod' },
          body: { userIds: [], ownerIds: [guestId.toString()] },
          user: prof,
        });
        await createAdminUsageHandlers(deps).updateAgentCollaborators(req, res);
        expect(status).toHaveBeenCalledWith(400);
        expect(deps.grantAgentAccess).not.toHaveBeenCalled();
      });

      it('claims an invited owner address into pendingCoOwners', async () => {
        const { prod } = world();
        const deps = createDeps(baseWorld({ agents: [prod], users: people }));
        const { req, res } = createReqRes({
          params: { agent_id: 'agent_prod' },
          body: { userIds: [], ownerEmails: ['newprof@illinois.edu'] },
          user: prof,
        });
        await createAdminUsageHandlers(deps).updateAgentCollaborators(req, res);
        expect(deps.setAgentMeta).toHaveBeenCalledWith(
          'agent_prod',
          expect.objectContaining({ pendingCoOwners: ['newprof@illinois.edu'] }),
        );
        expect(deps.sendCollaboratorInvite).toHaveBeenCalledWith(
          expect.objectContaining({ email: 'newprof@illinois.edu', role: 'owner' }),
        );
      });

      describe('transferAgent', () => {
        it('hands the agent to two people and leaves: grants first, then the old owner loses everything', async () => {
          const { prod, bobDraft } = world();
          prod.coAdmins = [anaId.toString()];
          const deps = createDeps(baseWorld({ agents: [prod, bobDraft], users: people }));
          const { req, res, status, json } = createReqRes({
            params: { agent_id: 'agent_prod' },
            body: { userIds: [anaId.toString(), ownId.toString()], me: 'leave' },
            user: prof,
          });
          await createAdminUsageHandlers(deps).transferAgent(req, res);
          expect(status).toHaveBeenCalledWith(200);
          const meta = deps.setAgentMeta.mock.calls[0][1];
          expect(String(meta.author)).toBe(anaId.toString());
          expect(meta).toMatchObject({
            coOwners: [ownId.toString()],
            coAdmins: [],
            collaborators: [bobId.toString()],
            pendingCollaborators: ['invited@illinois.edu'],
          });
          expect(deps.revokeAgentAccess).toHaveBeenCalledWith({
            userId: callerId.toString(),
            agentDbId: prod._id,
          });
          expect(deps.revokeAgentAccess).toHaveBeenCalledWith({
            userId: callerId.toString(),
            agentDbId: bobDraft._id,
          });
          const lastGrant = Math.max(...deps.grantAgentAccess.mock.invocationCallOrder);
          expect(Math.min(...deps.revokeAgentAccess.mock.invocationCallOrder)).toBeGreaterThan(
            lastGrant,
          );
          expect(deps.releaseAppKeyAgent).toHaveBeenCalledWith(callerId.toString(), 'agent_prod');
          expect(deps.sendRoleChange).toHaveBeenCalledWith(
            expect.objectContaining({ email: 'ana@illinois.edu', role: 'owner' }),
          );
          expect(deps.sendCollaboratorInvite).toHaveBeenCalledWith(
            expect.objectContaining({ email: 'olive@illinois.edu', role: 'owner' }),
          );
          const emailed = [...ids(deps.sendRoleChange), ...ids(deps.sendCollaboratorInvite)].map(
            (call) => call.email,
          );
          expect(emailed).not.toContain('prof@illinois.edu');
          expect(json.mock.calls[0][0].owners.map((ref: { id: string }) => ref.id)).toEqual([
            anaId.toString(),
            ownId.toString(),
          ]);
        });

        it('stays an owner: the author keeps the slot and the new people become co-owners', async () => {
          const { prod } = world();
          const deps = createDeps(baseWorld({ agents: [prod], users: people }));
          const { req, res } = createReqRes({
            params: { agent_id: 'agent_prod' },
            body: { userIds: [ownId.toString()], me: 'owner' },
            user: prof,
          });
          await createAdminUsageHandlers(deps).transferAgent(req, res);
          const meta = deps.setAgentMeta.mock.calls[0][1];
          expect(meta).not.toHaveProperty('author');
          expect(meta).toMatchObject({ coOwners: [ownId.toString()] });
          expect(deps.revokeAgentAccess).not.toHaveBeenCalled();
          expect(deps.releaseAppKeyAgent).not.toHaveBeenCalled();
        });

        it('becomes a co-admin: owner rows dropped, editor granted', async () => {
          const { prod } = world();
          const deps = createDeps(baseWorld({ agents: [prod], users: people }));
          const { req, res } = createReqRes({
            params: { agent_id: 'agent_prod' },
            body: { userIds: [ownId.toString()], me: 'coAdmin' },
            user: prof,
          });
          await createAdminUsageHandlers(deps).transferAgent(req, res);
          const meta = deps.setAgentMeta.mock.calls[0][1];
          expect(String(meta.author)).toBe(ownId.toString());
          expect(meta).toMatchObject({ coOwners: [], coAdmins: [callerId.toString()] });
          expect(deps.revokeAgentAccess).toHaveBeenCalledWith({
            userId: callerId.toString(),
            agentDbId: prod._id,
          });
          expect(deps.grantAgentAccess).toHaveBeenCalledWith(
            expect.objectContaining({ userId: callerId.toString(), role: 'editor' }),
          );
        });

        it('refuses a co-admin, an unknown person and a missing choice', async () => {
          const { prod } = world();
          prod.coAdmins = [bobId.toString()];
          const deps = createDeps(baseWorld({ agents: [prod], users: people }));
          const handlers = createAdminUsageHandlers(deps);
          const cases = [
            { user: ta, body: { userIds: [ownId.toString()], me: 'leave' }, code: 403 },
            {
              user: prof,
              body: { userIds: [new Types.ObjectId().toString()], me: 'leave' },
              code: 400,
            },
            { user: prof, body: { userIds: [ownId.toString()] }, code: 400 },
            { user: prof, body: { userIds: [callerId.toString()], me: 'leave' }, code: 400 },
          ];
          for (const { user, body, code } of cases) {
            const { req, res, status } = createReqRes({
              params: { agent_id: 'agent_prod' },
              body,
              user,
            });
            await handlers.transferAgent(req, res);
            expect(status).toHaveBeenCalledWith(code);
          }
          expect(deps.setAgentMeta).not.toHaveBeenCalled();
        });
      });
    });

    describe('postAgentDraft', () => {
      it('copies the draft onto production as a new version and marks the draft posted', async () => {
        const { prod, bobDraft } = world();
        bobDraft.instructions = 'Shorter answers.';
        bobDraft.model = 'gpt-5.5';
        bobDraft.tool_resources = { context: { file_ids: ['file_a', 'file_b'] } };
        const deps = createDeps(baseWorld({ agents: [prod, bobDraft], users: [bob] }), {
          getFiles: jest.fn(async () => [
            { file_id: 'file_a', filename: 'rubric.pdf', text: 'rubric text', embedded: true },
            { file_id: 'file_b', filename: 'notes.txt', text: 'notes', embedded: false },
          ]),
        });
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes({
          params: { agent_id: 'agent_prod', draft_id: 'agent_prod_bob' },
          user: prof,
        });
        await handlers.postAgentDraft(req, res);
        expect(status).toHaveBeenCalledWith(200);
        expect(json.mock.calls[0][0]).toEqual({ agent_id: 'agent_prod', version: 3 });
        const [filter, data, options] = deps.updateAgent.mock.calls[0] as [
          { id: string },
          Partial<IAgent>,
          { updatingUserId: string },
        ];
        expect(filter).toEqual({ id: 'agent_prod' });
        expect(data).toMatchObject({ instructions: 'Shorter answers.', model: 'gpt-5.5' });
        expect(data).not.toHaveProperty('author');
        expect(data).not.toHaveProperty('embed');
        expect(options.updatingUserId).toBe(callerId.toString());
        expect(deps.setAgentMeta).toHaveBeenCalledWith('agent_prod_bob', { postedVersion: 3 });
        expect(deps.copyDocuments).toHaveBeenCalledWith(
          expect.objectContaining({
            agentId: 'agent_prod',
            files: [expect.objectContaining({ file_id: 'file_a' })],
          }),
        );
        expect(data.tool_resources).toEqual({ context: { file_ids: ['file_a_copy', 'file_b'] } });
      });

      it('only the author may post', async () => {
        const { prod, bobDraft } = world();
        const deps = createDeps(baseWorld({ agents: [prod, bobDraft], users: [bob] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status } = createReqRes({
          params: { agent_id: 'agent_prod', draft_id: 'agent_prod_bob' },
          user: ta,
        });
        await handlers.postAgentDraft(req, res);
        expect(status).toHaveBeenCalledWith(403);
        expect(deps.updateAgent).not.toHaveBeenCalled();
      });

      it('refuses a draft of a different agent and an already-posted draft', async () => {
        const { prod, bobDraft } = world();
        const other = mockAgent({ id: 'agent_other', author: callerId });
        const posted = mockAgent({
          id: 'agent_prod_done',
          author: anaId,
          draftOf: 'agent_prod',
          postedVersion: 2,
        });
        const deps = createDeps(baseWorld({ agents: [prod, other, bobDraft, posted] }));
        const handlers = createAdminUsageHandlers(deps);

        const wrong = createReqRes({
          params: { agent_id: 'agent_other', draft_id: 'agent_prod_bob' },
          user: prof,
        });
        await handlers.postAgentDraft(wrong.req, wrong.res);
        expect(wrong.status).toHaveBeenCalledWith(404);

        const done = createReqRes({
          params: { agent_id: 'agent_prod', draft_id: 'agent_prod_done' },
          user: prof,
        });
        await handlers.postAgentDraft(done.req, done.res);
        expect(done.status).toHaveBeenCalledWith(409);
        expect(deps.updateAgent).not.toHaveBeenCalled();
      });

      it('still posts, with the ids shared, when copying documents fails', async () => {
        const { prod, bobDraft } = world();
        bobDraft.tool_resources = { context: { file_ids: ['file_a'] } };
        const deps = createDeps(baseWorld({ agents: [prod, bobDraft], users: [bob] }), {
          getFiles: jest.fn(async () => [
            { file_id: 'file_a', filename: 'a.pdf', text: 'x', embedded: true },
          ]),
          copyDocuments: jest.fn(async () => {
            throw new Error('RAG down');
          }),
        });
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status } = createReqRes({
          params: { agent_id: 'agent_prod', draft_id: 'agent_prod_bob' },
          user: prof,
        });
        await handlers.postAgentDraft(req, res);
        expect(status).toHaveBeenCalledWith(200);
        const [, data] = deps.updateAgent.mock.calls[0] as [unknown, Partial<IAgent>];
        expect(data.tool_resources).toEqual({ context: { file_ids: ['file_a'] } });
      });
    });

    describe('draft updates', () => {
      const BASE = 'Coach BADM 350 cases.\nAsk one question at a time.\nOffice hours: Tuesdays.';

      /** Production went v2 → v3 (new model, new document); Bob's draft started at v2. */
      function staleWorld() {
        const { prod, bobDraft } = world();
        const v2 = { name: 'Case Coach', model: 'gpt-6-luna', instructions: BASE };
        prod.versions = [{}, v2, {}] as IAgent['versions'];
        Object.assign(prod, v2, {
          model: 'gpt-6.1-sol',
          instructions: BASE.replace('Tuesdays', 'Thursdays'),
          tool_resources: { context: { file_ids: ['rubric_prod'] } },
        });
        Object.assign(bobDraft, v2, {
          instructions: BASE.replace('Tuesdays', 'Mondays'),
          conversation_starters: ['How is the case graded?'],
        });
        const files = [
          {
            file_id: 'rubric_prod',
            filename: 'rubric.pdf',
            filepath: '/r.pdf',
            text: 'r',
            embedded: true,
          },
        ];
        return { prod, bobDraft, files };
      }

      it('shows the owner what comes in, what stays and what clashes, and writes nothing', async () => {
        const { prod, bobDraft, files } = staleWorld();
        const deps = createDeps(baseWorld({ agents: [prod, bobDraft], users: [bob] }), {
          getFiles: jest.fn(async () => files),
        });
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes({
          params: { agent_id: 'agent_prod', draft_id: 'agent_prod_bob' },
          user: ta,
        });
        await handlers.previewDraftUpdate(req, res);
        expect(status).toHaveBeenCalledWith(200);
        const body = json.mock.calls[0][0] as AdminDraftUpdatePreview;
        expect(body.from).toBe(2);
        expect(body.to).toBe(3);
        expect(body.changes).toEqual(
          expect.arrayContaining([
            { field: 'model', from: 'production', before: 'gpt-6-luna', after: 'gpt-6.1-sol' },
            { field: 'tool_resources', from: 'production', before: null, after: '+ rubric.pdf' },
            expect.objectContaining({ field: 'conversation_starters', from: 'draft' }),
          ]),
        );
        expect(body.conflicts).toEqual([
          {
            id: 'instructions:0',
            field: 'instructions',
            context: 'Ask one question at a time.',
            mine: 'Office hours: Mondays.',
            theirs: 'Office hours: Thursdays.',
          },
        ]);
        expect(deps.updateAgent).not.toHaveBeenCalled();
        expect(deps.setAgentMeta).not.toHaveBeenCalled();
      });

      it('lets only the draft’s owner see or apply an update', async () => {
        const { prod, bobDraft } = staleWorld();
        const deps = createDeps(baseWorld({ agents: [prod, bobDraft], users: [bob] }));
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status } = createReqRes({
          params: { agent_id: 'agent_prod', draft_id: 'agent_prod_bob' },
          body: { to: 3, choices: { 'instructions:0': 'mine' } },
          user: prof,
        });
        await handlers.updateAgentDraft(req, res);
        expect(status).toHaveBeenCalledWith(403);
        expect(deps.updateAgent).not.toHaveBeenCalled();
      });

      it('writes nothing when production moved since the preview or a clash has no pick', async () => {
        const { prod, bobDraft } = staleWorld();
        const deps = createDeps(baseWorld({ agents: [prod, bobDraft], users: [bob] }));
        const handlers = createAdminUsageHandlers(deps);
        const params = { agent_id: 'agent_prod', draft_id: 'agent_prod_bob' };

        const moved = createReqRes({ params, body: { to: 2, choices: {} }, user: ta });
        await handlers.updateAgentDraft(moved.req, moved.res);
        expect(moved.status).toHaveBeenCalledWith(409);

        const unpicked = createReqRes({ params, body: { to: 3, choices: {} }, user: ta });
        await handlers.updateAgentDraft(unpicked.req, unpicked.res);
        expect(unpicked.status).toHaveBeenCalledWith(400);

        const malformed = createReqRes({
          params,
          body: { to: 3, choices: { x: 'both' } },
          user: ta,
        });
        await handlers.updateAgentDraft(malformed.req, malformed.res);
        expect(malformed.status).toHaveBeenCalledWith(400);

        expect(deps.updateAgent).not.toHaveBeenCalled();
        expect(deps.setAgentMeta).not.toHaveBeenCalled();
      });

      it('applies the merge to the draft with its own copy of a new document and moves its base', async () => {
        const { prod, bobDraft, files } = staleWorld();
        const deps = createDeps(baseWorld({ agents: [prod, bobDraft], users: [bob] }), {
          getFiles: jest.fn(async () => files),
        });
        const handlers = createAdminUsageHandlers(deps);
        const { req, res, status, json } = createReqRes({
          params: { agent_id: 'agent_prod', draft_id: 'agent_prod_bob' },
          body: { to: 3, choices: { 'instructions:0': 'theirs' } },
          user: ta,
        });
        await handlers.updateAgentDraft(req, res);
        expect(status).toHaveBeenCalledWith(200);
        expect(json.mock.calls[0][0]).toEqual({ draft_id: 'agent_prod_bob', draftBase: 3 });
        const [filter, data] = deps.updateAgent.mock.calls[0] as [{ id: string }, Partial<IAgent>];
        expect(filter).toEqual({ id: 'agent_prod_bob' });
        expect(data).toEqual({
          model: 'gpt-6.1-sol',
          instructions: BASE.replace('Tuesdays', 'Thursdays'),
          tool_resources: { context: { file_ids: ['rubric_prod_copy'] } },
        });
        expect(deps.copyDocuments).toHaveBeenCalledWith(
          expect.objectContaining({ agentId: 'agent_prod_bob', files: [files[0]] }),
        );
        expect(deps.setAgentMeta).toHaveBeenCalledWith('agent_prod_bob', { draftBase: 3 });
        expect(bobDraft.conversation_starters).toEqual(['How is the case graded?']);
      });
    });
  });
});

describe('parseEmbedSettings', () => {
  it('defaults the theme to light so older dashboard tabs keep saving', () => {
    expect(parseEmbedSettings({ audience: 'public', greeting: null })).toEqual({
      audience: 'public',
      theme: 'light',
    });
  });

  it('keeps a dark theme and rejects anything else', () => {
    expect(parseEmbedSettings({ audience: 'illinois', theme: 'dark' })?.theme).toBe('dark');
    expect(parseEmbedSettings({ audience: 'public', theme: 'purple' })).toBeNull();
  });
});
