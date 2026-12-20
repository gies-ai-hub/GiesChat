import { Types } from 'mongoose';
import { randomBytes } from 'node:crypto';
import {
  ResourceType,
  TEST_MODELS,
  PermissionBits,
  sanitizeLayout,
  ADMIN_ONLY_PROVIDERS,
} from 'librechat-data-provider';
import { logger, isValidObjectIdString } from '@librechat/data-schemas';
import type {
  AdminAgentRole,
  AdminDraftChoice,
  AdminAgentPeople,
  AdminTransferRole,
  AdminDashboardPanel,
  AdminWeeklyDigest,
  AdminModelTestAnswer,
  AdminDraftUpdatePreview,
  AdminCollaboratorsResponse,
  AdminSuggestQuestionsRequest,
  AdminAgentTranscripts,
  WebsitePage,
} from 'librechat-data-provider';
import type {
  IUser,
  IAgent,
  IGroup,
  IMongoFile,
  IAgentMeta,
  IAgentEmbed,
  IAgentTranscripts,
  AgentEmbedTheme,
  AgentEmbedAudience,
} from '@librechat/data-schemas';
import type { FilterQuery } from 'mongoose';
import type { Response } from 'express';
import type { ServerRequest } from '~/types/http';
import type { DraftDocument, DraftUpdatePlan } from './merge';
import type { ModelTestEndpoint } from './modelTest';
import type { TopicsModel, TopicsResult } from './topics';
import type { CrawlResult } from '~/sites/crawl';
import type { BuilderStep } from './prompt';
import {
  buildBuilderPrompt,
  parseBuilderBody,
  parseBuilderQuestions,
  parseBuilderInstructions,
  BUILDER_WRITE_SYSTEM_PROMPT,
  BUILDER_QUESTIONS_SYSTEM_PROMPT,
} from './prompt';
import { askJsonModel, summarizeTopics, TOPIC_SAMPLE_LIMIT } from './topics';
import {
  parseQuestions,
  buildQuestionsPrompt,
  QUESTIONS_SYSTEM_PROMPT,
  TEST_QUESTIONS_SYSTEM_PROMPT,
} from './questions';
import {
  runModelTest,
  parseModelTestBody,
  MODEL_TEST_QUESTION_MAX,
  MODEL_TEST_MAX_QUESTIONS,
} from './modelTest';
import { resolveSourceMatch } from './source';
import { planDraftUpdate } from './merge';
import { splitAgentDocuments } from '~/agents/resources';
import { toWebsiteItem } from '~/sites/store';
import { WebsiteError } from '~/sites/crawl';
import { extractFileContext } from '~/files/context';
import { countTokens } from '~/utils/tokenizer';
import { toAnalyticsBody } from './analytics';

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_DAYS = 30;
const MIN_DAYS = 1;
const MAX_DAYS = 365;

const AGENT_SCOPE_FIELDS =
  '_id id name author description avatar category course collaborators pendingCollaborators coAdmins pendingCoAdmins coOwners pendingCoOwners draftOf draftBase postedVersion transcripts embed.audience embed.greeting embed.theme +embed.key';
/** ponytail: `versions` is loaded whole to count it; switch to a `$size` aggregation if agents ever carry hundreds of versions. */
const AGENT_LIST_FIELDS = `${AGENT_SCOPE_FIELDS} versions`;
const DRAFT_FIELDS =
  '_id id name author draftOf draftBase postedVersion updatedAt embed.audience embed.greeting embed.theme +embed.key';
const EMBED_AUDIENCES: AgentEmbedAudience[] = ['public', 'illinois'];
const EMBED_THEMES: AgentEmbedTheme[] = ['light', 'dark'];
const EMBED_GREETING_MAX = 1000;
/** Only agents built from the class dashboard are listed there. Must match the client. */
const DASHBOARD_ORIGIN = 'dashboard';
const STUDENT_FIELDS = '_id name email';
/** Same projection, used where the people are colleagues rather than students. */
const USER_FIELDS = STUDENT_FIELDS;

/** Per-agent activity totals for the entities that actually have activity. */
export interface AgentUsageRow {
  agentId: string;
  conversationCount: number;
  userCount: number;
  messageCount: number;
  lastActivity: Date | null;
}

/** Per-student activity totals for the entities that actually have activity. */
export interface StudentUsageRow {
  userId: string;
  conversationCount: number;
  messageCount: number;
  lastActivity: Date | null;
}

export interface AgentUsageScope {
  agentIds: string[];
  /** `null` means every user; `[]` means no user (an empty group). */
  userIds: string[] | null;
  since: Date;
}

export interface StudentUsageScope {
  agentId: string;
  /** `null` means every user; `[]` means no user (an empty group). */
  userIds: string[] | null;
  since: Date;
}

export interface AgentAnalyticsScope {
  agentIds: string[];
  /** `null` means every user; `[]` means no user (an empty group). */
  userIds: string[] | null;
  since: Date;
  /** Extra conversation conditions from the Source filter; see `resolveSourceMatch`. */
  match?: Record<string, unknown>;
  /** Exclusive upper bound on message time; only the weekly digest sets it. */
  until?: Date;
}

/** Raw distributions from the pipeline. Buckets, medians, and zero-fill happen here. */
export interface AgentAnalyticsRaw {
  conversationCount: number;
  activeStudents: number;
  /** Students active on two or more distinct UTC days. */
  returningStudents: number;
  assistantMessageCount: number;
  erroredMessageCount: number;
  turnDistribution: { turns: number; conversations: number }[];
  studentDistribution: { conversations: number; students: number }[];
  daily: { date: string; conversations: number }[];
}

export interface AdminUsageDeps {
  findAgents: (
    filter: FilterQuery<IAgent>,
    fieldsToSelect?: string | string[] | null,
  ) => Promise<IAgent[]>;
  findAccessibleResources: (params: {
    userId: string;
    role?: string | null;
    resourceType: string;
    requiredPermissions: number;
  }) => Promise<Types.ObjectId[]>;
  findGroupById: (groupId: string, projection?: Record<string, 0 | 1>) => Promise<IGroup | null>;
  findUsers: (
    searchCriteria: FilterQuery<IUser>,
    fieldsToSelect?: string | string[] | null,
  ) => Promise<IUser[]>;
  aggregateAgentUsage: (scope: AgentUsageScope) => Promise<AgentUsageRow[]>;
  aggregateStudentUsage: (scope: StudentUsageScope) => Promise<StudentUsageRow[]>;
  aggregateAgentAnalytics: (scope: AgentAnalyticsScope) => Promise<AgentAnalyticsRaw>;
  sampleStudentMessages: (scope: AgentAnalyticsScope, limit: number) => Promise<string[]>;
  /** `null` when no model is configured; the topics panel then reports unavailable. */
  resolveTopicsModel: () => Promise<TopicsModel | null>;
  /** The endpoints Test models can call; empty when none is configured. */
  resolveModelTestEndpoints: () => Promise<ModelTestEndpoint[]>;
  searchDocuments: (params: {
    userId: string;
    agentId: string;
    fileIds: string[];
    query: string;
  }) => Promise<string>;
  askTestModel: (params: {
    endpoint: ModelTestEndpoint;
    model: string;
    system: string;
    question: string;
  }) => Promise<AdminModelTestAnswer>;
  updateUser: (userId: string, updateData: Partial<IUser>) => Promise<IUser | null>;
  /** Writes agents and addresses only; `stampAt` sets `lastSentAt` when the email turns on. */
  saveWeeklyDigestSettings: (
    userId: string,
    settings: AdminWeeklyDigest,
    stampAt?: Date,
  ) => Promise<void>;
  setAgentEmbed: (agentId: string, embed: IAgentEmbed | null) => Promise<IAgent | null>;
  /** The full document (tool_resources, versions), for cloning and posting. */
  getAgent: (filter: FilterQuery<IAgent>) => Promise<IAgent | null>;
  setAgentMeta: (agentId: string, meta: IAgentMeta) => Promise<IAgent | null>;
  createAgent: (data: Partial<IAgent> & { id: string; author: string }) => Promise<IAgent>;
  createAgentId: () => string;
  /**
   * ACL grant: `owner` for a draft's collaborator, `editor` for a co-admin on production,
   * `viewer` so the author and co-admins can open a draft in chat. `grantedBy` defaults
   * to the grantee.
   */
  grantAgentAccess: (params: {
    userId: string;
    agentDbId: Types.ObjectId | string;
    role: 'owner' | 'editor' | 'viewer';
    grantedBy?: string;
  }) => Promise<void>;
  /** Removes the user's grant on one agent, whatever its role. */
  revokeAgentAccess: (params: {
    userId: string;
    agentDbId: Types.ObjectId | string;
  }) => Promise<void>;
  updateAgent: (
    filter: FilterQuery<IAgent>,
    data: Partial<IAgent>,
    options: { updatingUserId: string; forceVersion?: boolean },
  ) => Promise<IAgent | null>;
  getFiles: (
    filter: FilterQuery<IMongoFile>,
    sort: null,
    select: Record<string, 0 | 1>,
  ) => Promise<IMongoFile[] | null>;
  /**
   * Copies search-indexed documents so `agentId` owns and can search them; returns
   * source file_id → copy file_id. The RAG API ignores a second embed of one file_id.
   */
  copyDocuments: (params: {
    req: ServerRequest;
    files: IMongoFile[];
    agentId: string;
  }) => Promise<Map<string, string>>;
  /** One invite email per newly added person, naming their role. Failures are logged, never surfaced. */
  sendCollaboratorInvite: (params: AgentPersonEmail) => Promise<void>;
  /** One email when someone already on the agent changes role. Failures are logged, never surfaced. */
  sendRoleChange: (params: AgentPersonEmail) => Promise<void>;
  /**
   * Drops the agent from the person's app keys. An app key lists its agents and never
   * re-checks ownership, so someone who stops owning an agent must leave it there.
   */
  releaseAppKeyAgent: (userId: string, agentId: string) => Promise<void>;
  /** Same-site crawl; throws `WebsiteError` for a malformed or private address. */
  crawlWebsite: (url: string) => Promise<CrawlResult>;
  /** GPT-6 Luna cleanup for the Test panel; plain text when Luna is unavailable. */
  cleanWebsitePages: (pages: WebsitePage[]) => Promise<WebsitePage[]>;
  /** Saves a fresh copy on the agent, then retires its older copies of the same address. */
  replaceWebsiteCopy: (params: {
    userId: string;
    agentId: string;
    crawl: CrawlResult;
    previous: IMongoFile[];
  }) => Promise<IMongoFile>;
  /**
   * Holds `manage:agents`, the capability that already bypasses agent ACLs: author powers
   * on every dashboard agent, and the Admin tab (`?view=admin`) that lists them all.
   */
  isAgentAdmin: (user: IUser) => Promise<boolean>;
  /** Holds `test:features`: may compare test models. Without it they are refused like an unknown id. */
  isTester?: (user: IUser) => Promise<boolean>;
}

export interface AgentPersonEmail {
  email: string;
  agentName: string;
  inviterName: string;
  role: AdminAgentRole;
}

type RoleAccessDeps = Pick<AdminUsageDeps, 'findAgents' | 'grantAgentAccess' | 'revokeAgentAccess'>;

/** Every owner of a dashboard agent: its author first, then its co-owners. */
export const ownersOf = (agent: Pick<IAgent, 'author' | 'coOwners'>): string[] => [
  ...new Set([String(agent.author), ...(agent.coOwners ?? []).map(String)]),
];

/**
 * The ACL rows a role needs on a production agent: an owner holds the owner rows the
 * creator gets (delete and share included), a co-admin edits it, and both can open its
 * open drafts in chat (a draft of their own already makes them its owner, so those are
 * skipped). `null` removes them. `wasOwner` first drops the owner rows a former owner
 * holds, the remote-agent one included, since a grant only replaces its own resource type.
 */
export async function setAgentRoleAccess(
  deps: RoleAccessDeps,
  params: {
    userId: string;
    agent: Pick<IAgent, '_id' | 'id' | 'author'>;
    role: 'owner' | 'coAdmin' | null;
    wasOwner?: boolean;
  },
): Promise<void> {
  const { userId, agent, role, wasOwner = false } = params;
  const drafts = await deps.findAgents({ draftOf: agent.id }, DRAFT_FIELDS);
  const reviewable = drafts
    .filter((draft) => draft.postedVersion == null && String(draft.author) !== userId)
    .map((draft) => draft._id as Types.ObjectId);
  const productionId = agent._id as Types.ObjectId;
  if (role == null) {
    await Promise.all(
      [productionId, ...reviewable].map((agentDbId) =>
        deps.revokeAgentAccess({ userId, agentDbId }),
      ),
    );
    return;
  }
  if (wasOwner && role !== 'owner') {
    await deps.revokeAgentAccess({ userId, agentDbId: productionId });
  }
  const grantedBy = String(agent.author);
  await Promise.all([
    deps.grantAgentAccess({
      userId,
      agentDbId: productionId,
      role: role === 'owner' ? 'owner' : 'editor',
      grantedBy,
    }),
    ...reviewable.map((agentDbId) =>
      deps.grantAgentAccess({ userId, agentDbId, role: 'viewer', grantedBy }),
    ),
  ]);
}

/** Granted on promotion or a claimed invite, revoked on demotion or removal. */
export const setCoAdminAccess = (
  deps: RoleAccessDeps,
  params: { userId: string; agent: Pick<IAgent, '_id' | 'id' | 'author'>; granted: boolean },
): Promise<void> =>
  setAgentRoleAccess(deps, { ...params, role: params.granted ? 'coAdmin' : null });

/** What the dashboard shows the professor; `key` is the only place it ever leaves the server. */
interface AgentEmbedItem {
  key: string;
  audience: AgentEmbedAudience;
  greeting: string | null;
  theme: AgentEmbedTheme;
}

/** A person named on a dashboard row: never an email-only identity, never a raw document. */
export interface UserRef {
  id: string;
  name: string;
  email: string;
}

export interface AgentDraftItem {
  draft_id: string;
  owner: UserRef;
  /** Production's version count when the draft was cloned. */
  draftBase: number;
  /** The production version this draft became, or `null` while it is still open. */
  postedVersion: number | null;
  updatedAt: string | null;
  /** Whether the caller owns this draft. */
  mine: boolean;
  /** The draft's test link, minted through the embed endpoints on the draft id. */
  embed: AgentEmbedItem | null;
}

const MAX_COLLABORATORS = 50;
/** Sign-in is Illinois SSO, so no other domain could ever claim an invite. */
const INVITE_DOMAIN = '@illinois.edu';
const EMAIL_PATTERN = /^[a-z0-9][a-z0-9._%+-]*@illinois\.edu$/;

/** Untrusted body → lowercased Illinois addresses, or `null` when malformed. */
export function parseInviteEmails(
  body: unknown,
  key: 'emails' | 'coAdminEmails' | 'ownerEmails' = 'emails',
): string[] | null {
  if (body == null || typeof body !== 'object') {
    return null;
  }
  const raw = (body as Partial<Record<typeof key, unknown>>)[key];
  if (raw === undefined) {
    return [];
  }
  if (!Array.isArray(raw) || raw.length > MAX_COLLABORATORS) {
    return null;
  }
  const emails = raw
    .filter((value): value is string => typeof value === 'string')
    .map((value) => value.trim().toLowerCase())
    .filter((value) => EMAIL_PATTERN.test(value) && value.endsWith(INVITE_DOMAIN));
  return [...new Set(emails)];
}

const MAX_DIGEST_EMAILS = 10;
const MAX_DIGEST_AGENTS = 100;

export type DigestSchedule = Pick<AdminWeeklyDigest, 'sendDay' | 'sendHour' | 'timezone'>;

/** Friday 5 PM Central, for anyone who never picked a time. */
export const DIGEST_DEFAULTS: DigestSchedule = {
  sendDay: 5,
  sendHour: 17,
  timezone: 'America/Chicago',
};

/** On means at least one address and one agent; anything less sends nothing. */
export function isDigestOn(digest: IUser['weeklyDigest']): boolean {
  return (digest?.emails?.length ?? 0) > 0 && (digest?.agentIds?.length ?? 0) > 0;
}

/** The stored schedule with the defaults filled in. */
export function digestSchedule(digest: IUser['weeklyDigest']): DigestSchedule {
  return {
    sendDay: digest?.sendDay ?? DIGEST_DEFAULTS.sendDay,
    sendHour: digest?.sendHour ?? DIGEST_DEFAULTS.sendHour,
    timezone: digest?.timezone ?? DIGEST_DEFAULTS.timezone,
  };
}

const isWholeIn = (value: unknown, max: number): value is number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max;

/** A zone the runtime can format in; anything else would make every boundary throw. */
function isTimezone(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 64) {
    return false;
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/**
 * Untrusted body → deduped agent ids, at most 10 Illinois addresses and a real schedule
 * (missing parts take the Friday 5 PM Central defaults), or `null`.
 */
export function parseDigestSettings(body: unknown): AdminWeeklyDigest | null {
  if (body == null || typeof body !== 'object') {
    return null;
  }
  const { agentIds, sendDay, sendHour, timezone } = body as Partial<
    Record<keyof AdminWeeklyDigest, unknown>
  >;
  if (
    !Array.isArray(agentIds) ||
    agentIds.length > MAX_DIGEST_AGENTS ||
    !agentIds.every((id): id is string => typeof id === 'string')
  ) {
    return null;
  }
  const emails = parseInviteEmails(body);
  if (emails === null || emails.length > MAX_DIGEST_EMAILS) {
    return null;
  }
  const schedule = {
    sendDay: sendDay ?? DIGEST_DEFAULTS.sendDay,
    sendHour: sendHour ?? DIGEST_DEFAULTS.sendHour,
    timezone: timezone ?? DIGEST_DEFAULTS.timezone,
  };
  if (
    !isWholeIn(schedule.sendDay, 6) ||
    !isWholeIn(schedule.sendHour, 23) ||
    !isTimezone(schedule.timezone)
  ) {
    return null;
  }
  return {
    agentIds: [...new Set(agentIds)],
    emails,
    sendDay: schedule.sendDay,
    sendHour: schedule.sendHour,
    timezone: schedule.timezone,
  };
}

/**
 * What a draft copies from production and what posting copies back. Identity,
 * sharing and bookkeeping (`id`, `author`, `embed`, `collaborators`, `versions`,
 * `draftOf`, `createdVia`) are deliberately absent: they belong to one document.
 */
export const DRAFT_FIELDS_TO_COPY = [
  'name',
  'description',
  'instructions',
  'avatar',
  'provider',
  'model',
  'model_parameters',
  'artifacts',
  'recursion_limit',
  'tools',
  'skills',
  'skills_enabled',
  'conversation_starters',
  'tool_resources',
  'category',
  'course',
  'autoModel',
  'tool_options',
  'memory_scope',
  'end_after_tools',
  'hide_sequential_outputs',
] as const;

type DraftField = (typeof DRAFT_FIELDS_TO_COPY)[number];
export type DraftFields = Pick<IAgent, DraftField>;

export function pickDraftFields(agent: IAgent): Partial<DraftFields> {
  return Object.fromEntries(
    DRAFT_FIELDS_TO_COPY.filter((field) => agent[field] !== undefined).map((field) => [
      field,
      agent[field],
    ]),
  ) as Partial<DraftFields>;
}

/**
 * Untrusted body → deduplicated ObjectId strings, or `null` when malformed. `userIds`
 * is required; `coAdminIds` came later, so an older client that omits it means none.
 */
export function parseCollaboratorIds(
  body: unknown,
  key: 'userIds' | 'coAdminIds' | 'ownerIds' = 'userIds',
): string[] | null {
  if (body == null || typeof body !== 'object') {
    return null;
  }
  const raw = (body as Partial<Record<typeof key, unknown>>)[key];
  if (raw === undefined && key !== 'userIds') {
    return [];
  }
  if (!Array.isArray(raw) || raw.length > MAX_COLLABORATORS) {
    return null;
  }
  const ids = raw.filter(
    (value): value is string => typeof value === 'string' && isValidObjectIdString(value),
  );
  return [...new Set(ids)];
}

/** Everyone a People save names: account ids and invited addresses, by role, highest first. */
export type RoleLists = Required<AdminAgentPeople>;

/** The six lists of a People save; `null` when any of them is malformed. */
export function parseRoleLists(body: unknown): RoleLists | null {
  const lists = {
    ownerIds: parseCollaboratorIds(body, 'ownerIds'),
    coAdminIds: parseCollaboratorIds(body, 'coAdminIds'),
    userIds: parseCollaboratorIds(body),
    ownerEmails: parseInviteEmails(body, 'ownerEmails'),
    coAdminEmails: parseInviteEmails(body, 'coAdminEmails'),
    emails: parseInviteEmails(body),
  };
  const { ownerIds, coAdminIds, userIds, ownerEmails, coAdminEmails, emails } = lists;
  if (!ownerIds || !coAdminIds || !userIds || !ownerEmails || !coAdminEmails || !emails) {
    return null;
  }
  return { ownerIds, coAdminIds, userIds, ownerEmails, coAdminEmails, emails };
}

/** What the person transferring an agent becomes. */
const TRANSFER_ROLES: AdminTransferRole[] = ['owner', 'coAdmin', 'leave'];

const DRAFT_CHOICES: AdminDraftChoice[] = ['mine', 'theirs'];

/** Untrusted body → the preview's version and one pick per conflict, or `null` when malformed. */
export function parseDraftUpdateBody(
  body: unknown,
): { to: number; choices: Record<string, AdminDraftChoice> } | null {
  if (body == null || typeof body !== 'object') {
    return null;
  }
  const { to, choices = {} } = body as { to?: unknown; choices?: unknown };
  if (
    typeof to !== 'number' ||
    !Number.isInteger(to) ||
    choices == null ||
    typeof choices !== 'object'
  ) {
    return null;
  }
  const entries = Object.entries(choices as Record<string, unknown>);
  if (entries.some(([, choice]) => !DRAFT_CHOICES.includes(choice as AdminDraftChoice))) {
    return null;
  }
  return { to, choices: Object.fromEntries(entries) as Record<string, AdminDraftChoice> };
}

/** Untrusted body → validated settings, or `null` when the body is malformed. */
export function parseEmbedSettings(body: unknown): Omit<IAgentEmbed, 'key'> | null {
  if (typeof body !== 'object' || body == null) {
    return null;
  }
  const {
    audience,
    greeting,
    theme = 'light',
  } = body as { audience?: unknown; greeting?: unknown; theme?: unknown };
  if (!EMBED_AUDIENCES.includes(audience as AgentEmbedAudience)) {
    return null;
  }
  if (!EMBED_THEMES.includes(theme as AgentEmbedTheme)) {
    return null;
  }
  if (greeting != null && typeof greeting !== 'string') {
    return null;
  }
  const trimmed = typeof greeting === 'string' ? greeting.trim().slice(0, EMBED_GREETING_MAX) : '';
  return {
    audience: audience as AgentEmbedAudience,
    theme: theme as AgentEmbedTheme,
    ...(trimmed ? { greeting: trimmed } : {}),
  };
}

const toEmbedItem = (embed: IAgentEmbed | undefined): AgentEmbedItem | null =>
  embed?.key
    ? {
        key: embed.key,
        audience: embed.audience,
        greeting: embed.greeting ?? null,
        theme: embed.theme ?? 'light',
      }
    : null;

/** The switch as the dashboard shows it; `null` while off. */
export const toTranscriptsItem = (
  transcripts: IAgentTranscripts | undefined,
): AdminAgentTranscripts | null =>
  transcripts?.enabled ? { enabled: true, since: new Date(transcripts.since).toISOString() } : null;

interface AgentUsageItem {
  agent_id: string;
  transcripts: AdminAgentTranscripts | null;
  name: string;
  description: string | null;
  avatar: NonNullable<IAgent['avatar']> | null;
  category: string | null;
  course: string | null;
  conversationCount: number;
  userCount: number;
  messageCount: number;
  lastActivity: string | null;
  /** Whether this caller holds DELETE on the agent — EDIT scope alone does not imply it. */
  canDelete: boolean;
  /** Live embed settings, or `null` when the agent is not embeddable. */
  embed: AgentEmbedItem | null;
  /** Production version students run — the count of saved versions. */
  version: number;
  /** The caller authored this agent, or acts as an admin in the Admin view: they alone set roles and delete it. */
  isAuthor: boolean;
  /** The caller runs this agent with the author: edits production and posts drafts. */
  isCoAdmin: boolean;
  /** The caller is listed as a collaborator: they draft and test, never edit production. */
  isCollaborator: boolean;
  /** Drafts of this agent not yet posted (all of them for the author and co-admins, the caller's own otherwise). */
  draftCount: number;
  /** Who built it; filled in the Admin view only, `null` otherwise. */
  owner: UserRef | null;
}

interface StudentUsageItem {
  userId: string;
  name: string;
  email: string;
  conversationCount: number;
  messageCount: number;
  lastActivity: string | null;
}

interface MemberScope {
  /** `false` when a groupId was supplied but names no group — malformed or nonexistent. */
  found: boolean;
  userIds: string[] | null;
  /** Display fields for the resolved members; `null` when no group narrowed the scope. */
  users: Map<string, IUser> | null;
}

interface AgentUsageParams {
  agent_id?: unknown;
}

interface DraftParams extends AgentUsageParams {
  draft_id?: unknown;
}

/** Untrusted query values are anything `qs` can produce, so only plain strings are honoured. */
function resolveSince(raw: unknown): Date {
  const days = typeof raw === 'string' ? parseInt(raw, 10) : Number.NaN;
  const effective = Number.isNaN(days)
    ? DEFAULT_DAYS
    : Math.min(Math.max(days, MIN_DAYS), MAX_DAYS);
  return new Date(Date.now() - effective * DAY_MS);
}

/** Newest activity first; agents never used go last. ISO strings order like the dates they hold. */
function byLatestActivityThenName<T extends { lastActivity: string | null; name: string }>(
  a: T,
  b: T,
): number {
  return (b.lastActivity ?? '').localeCompare(a.lastActivity ?? '') || a.name.localeCompare(b.name);
}

function byUsageThenName<T extends { conversationCount: number; name: string }>(
  a: T,
  b: T,
): number {
  return b.conversationCount - a.conversationCount || a.name.localeCompare(b.name);
}

/**
 * The security boundary: an agent is in scope when the caller authored it, holds an
 * EDIT grant on it, or is named in its `collaborators`. Narrowing by `agentId` keeps
 * the same boundary. A list call (no `agentId`) also drops drafts, so production
 * agents are the only rows; a lookup by id still finds a draft, which is how its
 * owner reaches the embed endpoints for the test link.
 *
 * `createdVia` narrows the list to agents built from the dashboard itself. It is a
 * presentation filter, not a permission — a client can set it freely, so it must
 * never be relied on for access. The `$or` below remains the only boundary.
 *
 * `admin` drops the `$or` for a `manage:agents` holder (see `isAgentAdmin`), the same
 * capability that already lets them load, save and delete any agent through
 * `/api/agents`. Resolve it with `findAgentForCaller` or `adminViewOf`, never from input.
 * The weekly digest calls it outside a request, with `admin` always false.
 */
export async function findDashboardAgents(
  deps: Pick<AdminUsageDeps, 'findAgents' | 'findAccessibleResources'>,
  user: IUser,
  agentId?: string,
  fields: string = AGENT_SCOPE_FIELDS,
  admin = false,
): Promise<IAgent[]> {
  const base: FilterQuery<IAgent> = {
    createdVia: DASHBOARD_ORIGIN,
    ...(agentId === undefined ? { draftOf: { $exists: false } } : { id: agentId }),
  };
  if (admin) {
    return deps.findAgents(base, fields);
  }
  const callerId = String(user._id);
  const editableIds = await deps.findAccessibleResources({
    userId: callerId,
    role: user.role,
    resourceType: ResourceType.AGENT,
    requiredPermissions: PermissionBits.EDIT,
  });
  const scope: FilterQuery<IAgent> = {
    ...base,
    $or: [
      { author: callerId },
      { _id: { $in: editableIds } },
      { collaborators: callerId },
      { coAdmins: callerId },
      { coOwners: callerId },
    ],
  };
  return deps.findAgents(scope, fields);
}

export function createAdminUsageHandlers(deps: AdminUsageDeps): {
  listAgentUsage: (req: ServerRequest, res: Response) => Promise<Response>;
  listAgentStudentUsage: (req: ServerRequest, res: Response) => Promise<Response>;
  listAgentAnalytics: (req: ServerRequest, res: Response) => Promise<Response>;
  listAgentTopics: (req: ServerRequest, res: Response) => Promise<Response>;
  getDashboardLayout: (req: ServerRequest, res: Response) => Promise<Response>;
  updateDashboardLayout: (req: ServerRequest, res: Response) => Promise<Response>;
  getWeeklyDigest: (req: ServerRequest, res: Response) => Promise<Response>;
  updateWeeklyDigest: (req: ServerRequest, res: Response) => Promise<Response>;
  updateAgentEmbed: (req: ServerRequest, res: Response) => Promise<Response>;
  revokeAgentEmbed: (req: ServerRequest, res: Response) => Promise<Response>;
  openAgentChat: (req: ServerRequest, res: Response) => Promise<Response>;
  updateAgentCollaborators: (req: ServerRequest, res: Response) => Promise<Response>;
  transferAgent: (req: ServerRequest, res: Response) => Promise<Response>;
  listAgentDrafts: (req: ServerRequest, res: Response) => Promise<Response>;
  openAgentDraft: (req: ServerRequest, res: Response) => Promise<Response>;
  postAgentDraft: (req: ServerRequest, res: Response) => Promise<Response>;
  previewDraftUpdate: (req: ServerRequest, res: Response) => Promise<Response>;
  updateAgentDraft: (req: ServerRequest, res: Response) => Promise<Response>;
  testAgentModels: (req: ServerRequest, res: Response) => Promise<Response>;
  suggestQuestions: (req: ServerRequest, res: Response) => Promise<Response>;
  builderQuestions: (req: ServerRequest, res: Response) => Promise<Response>;
  builderWrite: (req: ServerRequest, res: Response) => Promise<Response>;
  previewWebsite: (req: ServerRequest, res: Response) => Promise<Response>;
  saveAgentWebsite: (req: ServerRequest, res: Response) => Promise<Response>;
} {
  const {
    findAgents,
    findAccessibleResources,
    findGroupById,
    findUsers,
    aggregateAgentUsage,
    aggregateStudentUsage,
    aggregateAgentAnalytics,
    sampleStudentMessages,
    resolveTopicsModel,
    resolveModelTestEndpoints,
    searchDocuments,
    askTestModel,
    updateUser,
    saveWeeklyDigestSettings,
    setAgentEmbed,
    getAgent,
    setAgentMeta,
    createAgent,
    createAgentId,
    grantAgentAccess,
    updateAgent,
    getFiles,
    copyDocuments,
    sendCollaboratorInvite,
    sendRoleChange,
    releaseAppKeyAgent,
    crawlWebsite,
    cleanWebsitePages,
    replaceWebsiteCopy,
    isAgentAdmin,
    isTester = async () => false,
  } = deps;

  const findScopedAgents = (
    user: IUser,
    agentId?: string,
    fields?: string,
    admin?: boolean,
  ): Promise<IAgent[]> => findDashboardAgents(deps, user, agentId, fields, admin);

  /** One agent by id. `admin` reports author powers through `manage:agents`, whatever the agent. */
  async function findAgentForCaller(
    user: IUser,
    agentId: string,
    fields?: string,
  ): Promise<{ agent: IAgent | undefined; admin: boolean }> {
    const admin = await isAgentAdmin(user);
    const [agent] = await findScopedAgents(user, agentId, fields, admin);
    return { agent, admin };
  }

  /**
   * `?view=admin` lists every owner's agents. `true` for a `manage:agents` holder, `false`
   * when the view was not asked for, `null` when it was asked for by anyone else.
   */
  /** `?agentId=` narrows analytics and topics to one agent in scope; absent means all of them. */
  const oneAgent = (req: ServerRequest): string | undefined =>
    typeof req.query.agentId === 'string' && req.query.agentId !== ''
      ? req.query.agentId
      : undefined;

  async function adminViewOf(req: ServerRequest, user: IUser): Promise<boolean | null> {
    if (req.query.view !== 'admin') {
      return false;
    }
    return (await isAgentAdmin(user)) ? true : null;
  }

  /** Who made this agent; for a draft, the person drafting. Production uses `isOwner`. */
  function isAuthor(user: IUser, agent: IAgent): boolean {
    return String(agent.author) === String(user._id);
  }

  /** The author or a co-owner: every owner power, from deleting the agent to setting roles. */
  function isOwner(user: IUser, agent: IAgent): boolean {
    return ownersOf(agent).includes(String(user._id));
  }

  function isCoAdmin(user: IUser, agent: IAgent): boolean {
    return !isOwner(user, agent) && (agent.coAdmins ?? []).includes(String(user._id));
  }

  /** An owner or co-admin: sees every draft and may post one. Setting roles stays with owners. */
  function canManage(user: IUser, agent: IAgent): boolean {
    return isOwner(user, agent) || isCoAdmin(user, agent);
  }

  function isCollaborator(user: IUser, agent: IAgent): boolean {
    return !canManage(user, agent) && (agent.collaborators ?? []).includes(String(user._id));
  }

  /**
   * Whether an ACL grant (direct, group, role or public) gives the caller `bits` on the agent.
   * A collaborator is in scope so they can reach their draft, but holds no grant on
   * production; an ACL EDIT share is the only other way to write to the agent itself.
   */
  async function holdsAgent(user: IUser, agent: IAgent, bits: number): Promise<boolean> {
    const ids = await findAccessibleResources({
      userId: String(user._id),
      role: user.role,
      resourceType: ResourceType.AGENT,
      requiredPermissions: bits,
    });
    return ids.some((id) => String(id) === String(agent._id));
  }

  /** Every draft of the given production agents; callers narrow to the ones the caller may see. */
  async function findDraftsOf(agentIds: string[]): Promise<IAgent[]> {
    if (agentIds.length === 0) {
      return [];
    }
    return findAgents({ draftOf: { $in: agentIds } }, DRAFT_FIELDS);
  }

  /** The author, co-admins and admins see every unposted draft; anyone else only their own. */
  function visibleDrafts(user: IUser, agent: IAgent, drafts: IAgent[], admin = false): IAgent[] {
    const unposted = drafts.filter(
      (draft) => draft.draftOf === agent.id && draft.postedVersion == null,
    );
    return admin || canManage(user, agent)
      ? unposted
      : unposted.filter((draft) => isAuthor(user, draft));
  }

  /**
   * DELETE is a distinct permission bit from EDIT, so an agent can be in scope for the
   * usage list yet not be deletable by this caller. Reported per row so the dashboard
   * never renders a delete control that would come back 403.
   */
  async function findDeletableAgentIds(user: IUser): Promise<Set<string>> {
    const ids = await findAccessibleResources({
      userId: String(user._id),
      role: user.role,
      resourceType: ResourceType.AGENT,
      requiredPermissions: PermissionBits.DELETE,
    });
    return new Set(ids.map((id) => String(id)));
  }

  /**
   * `memberIds` holds `idOnTheSource` (an Entra GUID for every SSO user), not user
   * ObjectIds, while conversations and messages key on the mongo `_id`. Resolving
   * here is what keeps a class filter from matching zero activity. A member that
   * resolves to no user keeps its raw id so it still appears as a zero row rather
   * than silently vanishing from the roster.
   */
  async function resolveMemberScope(groupId: string | undefined): Promise<MemberScope> {
    if (groupId === undefined) {
      return { found: true, userIds: null, users: null };
    }
    /** A malformed id would make `findGroupById` throw a CastError and surface as a 500. */
    if (!isValidObjectIdString(groupId)) {
      return { found: false, userIds: null, users: null };
    }
    const group = await findGroupById(groupId, { memberIds: 1 });
    if (!group) {
      return { found: false, userIds: null, users: null };
    }

    const memberIds = Array.from(new Set(group.memberIds ?? []));
    if (memberIds.length === 0) {
      return { found: true, userIds: [], users: new Map<string, IUser>() };
    }

    const objectIds = memberIds.filter(isValidObjectIdString);
    const conditions: FilterQuery<IUser>[] = [{ idOnTheSource: { $in: memberIds } }];
    if (objectIds.length > 0) {
      conditions.push({ _id: { $in: objectIds } });
    }
    const members = await findUsers({ $or: conditions }, `${STUDENT_FIELDS} idOnTheSource`);

    const byMemberId = new Map<string, IUser>();
    for (const member of members) {
      if (member.idOnTheSource) {
        byMemberId.set(member.idOnTheSource, member);
      }
      byMemberId.set(String(member._id), member);
    }

    const users = new Map<string, IUser>();
    const seen = new Set<string>();
    const userIds: string[] = [];
    for (const memberId of memberIds) {
      const member = byMemberId.get(memberId);
      const userId = member === undefined ? memberId : String(member._id);
      if (seen.has(userId)) {
        continue;
      }
      seen.add(userId);
      userIds.push(userId);
      if (member !== undefined) {
        users.set(userId, member);
      }
    }

    return { found: true, userIds, users };
  }

  /** Resolves display fields for ids that are native user ObjectIds; others stay unresolved. */
  async function resolveUsers(userIds: string[]): Promise<Map<string, IUser>> {
    const lookupIds = userIds.filter(isValidObjectIdString);
    if (lookupIds.length === 0) {
      return new Map<string, IUser>();
    }
    const users = await findUsers({ _id: { $in: lookupIds } }, STUDENT_FIELDS);
    return new Map(users.map((user) => [String(user._id), user]));
  }

  async function listAgentUsageHandler(req: ServerRequest, res: Response) {
    const caller = req.user;
    if (!caller?._id) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const rawGroupId = req.query.groupId;
    if (rawGroupId !== undefined && typeof rawGroupId !== 'string') {
      return res.status(400).json({ error: 'groupId must be a string' });
    }

    const since = resolveSince(req.query.days);

    try {
      const admin = await adminViewOf(req, caller);
      if (admin === null) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      const scope = await resolveMemberScope(rawGroupId);
      if (!scope.found) {
        return res.status(404).json({ error: 'Group not found' });
      }

      const agents = await findScopedAgents(caller, undefined, AGENT_LIST_FIELDS, admin);
      const agentIds = agents.map((agent) => agent.id);
      const [usage, deletableIds, drafts, owners] = await Promise.all([
        aggregateAgentUsage({ agentIds, userIds: scope.userIds, since }),
        admin ? new Set<string>() : findDeletableAgentIds(caller),
        findDraftsOf(agentIds),
        admin
          ? findUserRefs([...new Set(agents.map((agent) => String(agent.author)))])
          : new Map<string, UserRef>(),
      ]);
      const usageByAgent = new Map(usage.map((row) => [row.agentId, row]));

      /** The Admin view acts with author powers on every row, so it reports them. */
      const items: AgentUsageItem[] = agents.map((agent) => {
        const row = usageByAgent.get(agent.id);
        return {
          agent_id: agent.id,
          name: agent.name ?? '',
          description: agent.description ?? null,
          avatar: agent.avatar ?? null,
          category: agent.category ?? null,
          course: agent.course ?? null,
          conversationCount: row?.conversationCount ?? 0,
          userCount: row?.userCount ?? 0,
          messageCount: row?.messageCount ?? 0,
          lastActivity: row?.lastActivity?.toISOString() ?? null,
          canDelete: admin || isOwner(caller, agent) || deletableIds.has(String(agent._id)),
          embed: toEmbedItem(agent.embed),
          transcripts: toTranscriptsItem(agent.transcripts),
          version: agent.versions?.length ?? 0,
          isAuthor: admin || isOwner(caller, agent),
          isCoAdmin: !admin && isCoAdmin(caller, agent),
          isCollaborator: !admin && isCollaborator(caller, agent),
          draftCount: visibleDrafts(caller, agent, drafts, admin).length,
          owner: admin ? (owners.get(String(agent.author)) ?? null) : null,
        };
      });
      items.sort(byLatestActivityThenName);

      return res.status(200).json({ agents: items });
    } catch (error) {
      logger.error('[adminUsage] listAgentUsage error:', error);
      return res.status(500).json({ error: 'Failed to list agent usage' });
    }
  }

  async function listAgentStudentUsageHandler(req: ServerRequest, res: Response) {
    if (!req.user?._id) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const { agent_id: rawAgentId } = req.params as AgentUsageParams;
    if (typeof rawAgentId !== 'string' || rawAgentId === '') {
      return res.status(400).json({ error: 'agent_id must be a string' });
    }

    const rawGroupId = req.query.groupId;
    if (rawGroupId !== undefined && typeof rawGroupId !== 'string') {
      return res.status(400).json({ error: 'groupId must be a string' });
    }

    const since = resolveSince(req.query.days);

    try {
      const { agent } = await findAgentForCaller(req.user, rawAgentId);
      if (!agent) {
        return res.status(403).json({ error: 'Forbidden' });
      }

      const scope = await resolveMemberScope(rawGroupId);
      if (!scope.found) {
        return res.status(404).json({ error: 'Group not found' });
      }

      const usage = await aggregateStudentUsage({
        agentId: rawAgentId,
        userIds: scope.userIds,
        since,
      });
      const usageByUser = new Map(usage.map((row) => [row.userId, row]));

      /** With a group, every member is listed — non-participation is the signal faculty want. */
      const userIds = scope.userIds ?? usage.map((row) => row.userId);
      /** The group path already resolved its members; re-reading them would be a second round trip. */
      const usersById = scope.users ?? (await resolveUsers(userIds));

      const items: StudentUsageItem[] = userIds.map((userId) => {
        const row = usageByUser.get(userId);
        const user = usersById.get(userId);
        return {
          userId,
          name: user?.name ?? '',
          email: user?.email ?? '',
          conversationCount: row?.conversationCount ?? 0,
          messageCount: row?.messageCount ?? 0,
          lastActivity: row?.lastActivity?.toISOString() ?? null,
        };
      });
      items.sort(byUsageThenName);

      return res.status(200).json({ agent_id: rawAgentId, students: items });
    } catch (error) {
      logger.error('[adminUsage] listAgentStudentUsage error:', error);
      return res.status(500).json({ error: 'Failed to list student usage' });
    }
  }

  /** Embed guests of these agents; their only mark is on the user. */
  async function findGuestIds(agentIds: string[]): Promise<string[]> {
    const guests = await findUsers({ provider: 'guest', embedAgentId: { $in: agentIds } }, '_id');
    return guests.map((user) => String(user._id));
  }

  async function listAgentAnalyticsHandler(req: ServerRequest, res: Response) {
    const caller = req.user;
    if (!caller?._id) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const rawGroupId = req.query.groupId;
    if (rawGroupId !== undefined && typeof rawGroupId !== 'string') {
      return res.status(400).json({ error: 'groupId must be a string' });
    }

    const since = resolveSince(req.query.days);

    try {
      const admin = await adminViewOf(req, caller);
      if (admin === null) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      const scope = await resolveMemberScope(rawGroupId);
      if (!scope.found) {
        return res.status(404).json({ error: 'Group not found' });
      }

      const agents = await findScopedAgents(caller, oneAgent(req), undefined, admin);
      const agentIds = agents.map((agent) => agent.id);
      const match = await resolveSourceMatch(req.query.source, agentIds, findGuestIds);
      if (match === null) {
        return res.status(400).json({ error: 'Unknown source' });
      }
      const raw = await aggregateAgentAnalytics({
        agentIds,
        userIds: scope.userIds,
        since,
        match,
      });

      const body = toAnalyticsBody(
        raw,
        { since, until: new Date() },
        scope.userIds?.length ?? raw.activeStudents,
      );
      return res.status(200).json(body);
    } catch (error) {
      logger.error('[adminUsage] listAgentAnalytics error:', error);
      return res.status(500).json({ error: 'Failed to load analytics' });
    }
  }

  /**
   * What students ask, as topic labels and counts. Same scope as the analytics;
   * the model sees message text only and the client sees labels only.
   */
  async function listAgentTopicsHandler(req: ServerRequest, res: Response) {
    const caller = req.user;
    if (!caller?._id) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const rawGroupId = req.query.groupId;
    if (rawGroupId !== undefined && typeof rawGroupId !== 'string') {
      return res.status(400).json({ error: 'groupId must be a string' });
    }

    const since = resolveSince(req.query.days);

    try {
      const admin = await adminViewOf(req, caller);
      if (admin === null) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      const [scope, agents, llm] = await Promise.all([
        resolveMemberScope(rawGroupId),
        findScopedAgents(caller, oneAgent(req), undefined, admin),
        resolveTopicsModel(),
      ]);
      if (!scope.found) {
        return res.status(404).json({ error: 'Group not found' });
      }
      if (llm === null) {
        return res.status(503).json({ error: 'No model configured for topics' });
      }

      const agentIds = agents.map((agent) => agent.id).sort();
      const match = await resolveSourceMatch(req.query.source, agentIds, findGuestIds);
      if (match === null) {
        return res.status(400).json({ error: 'Unknown source' });
      }
      const source = typeof req.query.source === 'string' ? req.query.source : '';
      const day = since.toISOString().slice(0, 10);
      const cacheKey = `${String(caller._id)}|${rawGroupId ?? ''}|${source}|${day}|${agentIds.join(',')}`;
      const texts = await sampleStudentMessages(
        { agentIds, userIds: scope.userIds, since, match },
        TOPIC_SAMPLE_LIMIT,
      );
      const body: TopicsResult = await summarizeTopics(cacheKey, texts, llm);
      return res.status(200).json(body);
    } catch (error) {
      logger.error('[adminUsage] listAgentTopics error:', error);
      return res.status(502).json({ error: 'Failed to summarize topics' });
    }
  }

  /**
   * A personal display preference, not class data — which is why these two carry
   * `access:admin` alone and touch nothing but the caller's own document.
   */
  async function getDashboardLayoutHandler(req: ServerRequest, res: Response) {
    const caller = req.user;
    if (!caller?._id) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    return res.status(200).json({ panels: sanitizeLayout(caller.dashboardPanels) });
  }

  async function updateDashboardLayoutHandler(req: ServerRequest, res: Response) {
    const caller = req.user;
    if (!caller?._id) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const { panels: rawPanels } = (req.body ?? {}) as { panels?: unknown };
    if (!Array.isArray(rawPanels)) {
      return res.status(400).json({ error: 'panels must be an array' });
    }

    const panels: AdminDashboardPanel[] = sanitizeLayout(rawPanels);

    try {
      /** The caller's own id, never a body or path parameter — one professor's layout is not another's. */
      await updateUser(String(caller._id), { dashboardPanels: panels });
      return res.status(200).json({ panels });
    } catch (error) {
      logger.error('[adminUsage] updateDashboardLayout error:', error);
      return res.status(500).json({ error: 'Failed to save dashboard layout' });
    }
  }

  async function getWeeklyDigestHandler(req: ServerRequest, res: Response) {
    const caller = req.user;
    if (!caller?._id) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    const digest = caller.weeklyDigest;
    const settings: AdminWeeklyDigest = {
      agentIds: digest?.agentIds ?? [],
      emails: digest?.emails ?? [],
      ...digestSchedule(digest),
    };
    return res.status(200).json(settings);
  }

  /**
   * The caller's own weekly email. Agents outside their dashboard scope are dropped here and
   * again at send time. Turning it on, or moving it to another day, hour or timezone, stamps
   * `lastSentAt` so the next email waits for the chosen time instead of going out at once
   * because that time already passed this week. Otherwise the stamp belongs to the sweep alone.
   */
  async function updateWeeklyDigestHandler(req: ServerRequest, res: Response) {
    const caller = req.user;
    if (!caller?._id) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    const parsed = parseDigestSettings(req.body);
    if (parsed === null) {
      return res.status(400).json({ error: 'Invalid weekly email settings' });
    }

    try {
      const scoped = new Set((await findScopedAgents(caller, undefined, 'id')).map((a) => a.id));
      const settings: AdminWeeklyDigest = {
        ...parsed,
        agentIds: parsed.agentIds.filter((id) => scoped.has(id)),
      };
      const before = digestSchedule(caller.weeklyDigest);
      const keepsStamp =
        isDigestOn(caller.weeklyDigest) &&
        before.sendDay === settings.sendDay &&
        before.sendHour === settings.sendHour &&
        before.timezone === settings.timezone;
      await saveWeeklyDigestSettings(
        String(caller._id),
        settings,
        keepsStamp ? undefined : new Date(),
      );
      return res.status(200).json(settings);
    } catch (error) {
      logger.error('[adminUsage] updateWeeklyDigest error:', error);
      return res.status(500).json({ error: 'Failed to save weekly email settings' });
    }
  }

  /**
   * Turns embedding on, or updates its settings. The key is minted once and kept
   * across settings edits so a link already pasted into Canvas keeps working;
   * revoking is the only way to rotate it. Scope is the same author-or-EDIT
   * boundary as every other handler here.
   */
  async function updateAgentEmbed(req: ServerRequest, res: Response): Promise<Response> {
    const rawAgentId = (req.params as AgentUsageParams).agent_id;
    if (typeof rawAgentId !== 'string') {
      return res.status(400).json({ error: 'agent_id is required' });
    }
    const settings = parseEmbedSettings(req.body);
    if (settings == null) {
      return res.status(400).json({ error: 'Invalid embed settings' });
    }
    const caller = req.user;
    if (caller == null) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    try {
      const { agent } = await findAgentForCaller(caller, rawAgentId);
      if (!agent) {
        return res.status(404).json({ error: 'Agent not found' });
      }
      const key = agent.embed?.key ?? randomBytes(16).toString('hex');
      const updated = await setAgentEmbed(agent.id, { key, ...settings });
      return res.status(200).json({ embed: toEmbedItem(updated?.embed) });
    } catch (error) {
      logger.error('[adminUsage] updateAgentEmbed error:', error);
      return res.status(500).json({ error: 'Failed to update embed settings' });
    }
  }

  /** Stops new visits immediately; tabs already open run until their token lapses. */
  async function revokeAgentEmbed(req: ServerRequest, res: Response): Promise<Response> {
    const rawAgentId = (req.params as AgentUsageParams).agent_id;
    if (typeof rawAgentId !== 'string') {
      return res.status(400).json({ error: 'agent_id is required' });
    }
    const caller = req.user;
    if (caller == null) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    try {
      const { agent } = await findAgentForCaller(caller, rawAgentId);
      if (!agent) {
        return res.status(404).json({ error: 'Agent not found' });
      }
      await setAgentEmbed(agent.id, null);
      return res.status(200).json({ embed: null });
    } catch (error) {
      logger.error('[adminUsage] revokeAgentEmbed error:', error);
      return res.status(500).json({ error: 'Failed to revoke embed' });
    }
  }

  /**
   * The chat lists only agents the caller holds VIEW on; `manage:agents` passes every
   * per-request check but never adds to that list. So an admin opening someone else's agent
   * gets an ordinary viewer grant, and only when they hold no access at all:
   * `grantPermission` replaces a user's entry, so granting over a higher role would demote it.
   */
  async function openAgentChat(req: ServerRequest, res: Response): Promise<Response> {
    const rawAgentId = (req.params as AgentUsageParams).agent_id;
    if (typeof rawAgentId !== 'string') {
      return res.status(400).json({ error: 'agent_id is required' });
    }
    const caller = req.user;
    if (caller == null) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    try {
      const { agent, admin } = await findAgentForCaller(caller, rawAgentId);
      if (!agent) {
        return res.status(404).json({ error: 'Agent not found' });
      }
      if (!admin) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      const granted = !(await holdsAgent(caller, agent, PermissionBits.VIEW));
      if (granted) {
        await grantAgentAccess({
          userId: String(caller._id),
          agentDbId: agent._id,
          role: 'viewer',
        });
      }
      return res.status(200).json({ granted });
    } catch (error) {
      logger.error('[adminUsage] openAgentChat error:', error);
      return res.status(500).json({ error: 'Failed to open the agent' });
    }
  }

  const toUserRef = (user: IUser): UserRef => ({
    id: String(user._id),
    name: user.name ?? '',
    email: user.email ?? '',
  });

  async function findUserRefs(ids: string[]): Promise<Map<string, UserRef>> {
    if (ids.length === 0) {
      return new Map();
    }
    const users = await findUsers({ _id: { $in: ids } }, STUDENT_FIELDS);
    return new Map(users.map((user) => [String(user._id), toUserRef(user)]));
  }

  /** Who held which role before this save, keyed by account id and by pending email. */
  function previousRoles(agent: IAgent): Map<string, AdminAgentRole> {
    const entries: [string[] | undefined, AdminAgentRole][] = [
      [agent.collaborators, 'collaborator'],
      [agent.pendingCollaborators, 'collaborator'],
      [agent.coAdmins, 'coAdmin'],
      [agent.pendingCoAdmins, 'coAdmin'],
      [ownersOf(agent), 'owner'],
      [agent.pendingCoOwners, 'owner'],
    ];
    return new Map(
      entries.flatMap(([keys, role]) => (keys ?? []).map((key) => [String(key), role] as const)),
    );
  }

  type SaveRolesResult =
    | { ok: true; body: AdminCollaboratorsResponse }
    | { ok: false; status: number; error: string };

  /**
   * Replaces who holds which role on a production agent. An earlier list wins, so someone
   * named twice keeps the higher role; an invited address with an account joins at once.
   * Every owner holds the creator's ACL rows. `author` stays while its holder still owns
   * the agent and otherwise moves to the first owner listed. New access is granted before
   * any is taken away, and a former owner's app keys drop the agent. Newcomers get an
   * invite naming their role, people whose role changed one notice; never the caller.
   */
  async function saveRoles(
    caller: IUser,
    agent: IAgent,
    lists: RoleLists,
  ): Promise<SaveRolesResult> {
    const callerId = String(caller._id);
    const ordered: [AdminAgentRole, string[], string[]][] = [
      ['owner', lists.ownerIds, lists.ownerEmails],
      ['coAdmin', lists.coAdminIds, lists.coAdminEmails],
      ['collaborator', lists.userIds, lists.emails],
    ];
    const allEmails = [...new Set(ordered.flatMap(([, , emails]) => emails))];
    const existing =
      allEmails.length > 0 ? await findUsers({ email: { $in: allEmails } }, USER_FIELDS) : [];
    const byEmail = new Map(
      existing.map((user) => [user.email?.toLowerCase() ?? '', String(user._id)]),
    );
    const known = await findUserRefs([...new Set(ordered.flatMap(([, ids]) => ids))]);
    for (const user of [caller, ...existing]) {
      known.set(String(user._id), toUserRef(user));
    }

    const roles = new Map<string, AdminAgentRole>();
    const pendingRoles = new Map<string, AdminAgentRole>();
    for (const [role, ids, emails] of ordered) {
      for (const id of [...ids, ...emails.flatMap((email) => byEmail.get(email) ?? [])]) {
        if (known.has(id) && !roles.has(id)) {
          roles.set(id, role);
        }
      }
      for (const email of emails) {
        if (!byEmail.has(email) && !pendingRoles.has(email)) {
          pendingRoles.set(email, role);
        }
      }
    }

    const keysWith = (source: Map<string, AdminAgentRole>, role: AdminAgentRole) =>
      [...source].filter(([, held]) => held === role).map(([key]) => key);
    const before = previousRoles(agent);
    const owners = keysWith(roles, 'owner');
    if (owners.length === 0) {
      return { ok: false, status: 400, error: 'An agent needs at least one owner' };
    }
    const emailOf = (id: string) => known.get(id)?.email.trim().toLowerCase() ?? '';
    if (owners.some((id) => before.get(id) !== 'owner' && !EMAIL_PATTERN.test(emailOf(id)))) {
      return { ok: false, status: 400, error: 'Owners need an Illinois account' };
    }
    const currentAuthor = String(agent.author);
    const author = owners.includes(currentAuthor) ? currentAuthor : owners[0];
    const meta: IAgentMeta = {
      collaborators: keysWith(roles, 'collaborator'),
      pendingCollaborators: keysWith(pendingRoles, 'collaborator'),
      coAdmins: keysWith(roles, 'coAdmin'),
      pendingCoAdmins: keysWith(pendingRoles, 'coAdmin'),
      coOwners: owners.filter((id) => id !== author),
      pendingCoOwners: keysWith(pendingRoles, 'owner'),
      ...(author === currentAuthor ? {} : { author: new Types.ObjectId(author) }),
    };

    /** Collaborators hold no ACL on production, so only owners and co-admins move. */
    const access = (role?: AdminAgentRole) =>
      role === 'owner' || role === 'coAdmin' ? role : null;
    const accountIds = new Set([...ownersOf(agent), ...(agent.coAdmins ?? []), ...roles.keys()]);
    const moves = [...accountIds].flatMap((userId) => {
      const was = access(before.get(userId));
      const now = access(roles.get(userId));
      return was === now ? [] : [{ userId, was, now }];
    });
    const losesAccess = (move: (typeof moves)[number]) =>
      move.now == null || (move.was === 'owner' && move.now === 'coAdmin');
    const apply = (move: (typeof moves)[number]) =>
      setAgentRoleAccess(deps, {
        userId: move.userId,
        agent,
        role: move.now,
        wasOwner: move.was === 'owner',
      });
    await Promise.all(moves.filter((move) => !losesAccess(move)).map(apply));
    await setAgentMeta(agent.id, meta);
    await Promise.all([
      ...moves.filter(losesAccess).map(apply),
      ...moves
        .filter((move) => move.was === 'owner')
        .map((move) => releaseAppKeyAgent(move.userId, agent.id)),
    ]);

    /** Read before the write: a new person gets an invite, a changed role one notice. */
    const people = [
      ...[...roles].map(([id, role]) => ({
        id,
        email: emailOf(id),
        role,
        previous: before.get(id) ?? before.get(emailOf(id)),
      })),
      ...[...pendingRoles].map(([email, role]) => ({
        id: email,
        email,
        role,
        previous: before.get(email),
      })),
    ].filter((person) => person.email !== '' && person.id !== callerId);
    const invites = people.filter((person) => person.previous == null);
    const changes = people.filter(
      (person) => person.previous != null && person.previous !== person.role,
    );
    const inviterName = caller.name ?? caller.email ?? '';
    const notify = (
      send: (params: AgentPersonEmail) => Promise<void>,
      { email, role }: { email: string; role: AdminAgentRole },
    ) =>
      send({ email, agentName: agent.name ?? '', inviterName, role }).catch((error) =>
        logger.warn(`[adminUsage] could not email ${email} about their role`, error),
      );
    await Promise.all([
      ...invites.map((person) => notify(sendCollaboratorInvite, person)),
      ...changes.map((person) => notify(sendRoleChange, person)),
    ]);

    const refs = (ids: string[] = []) => ids.flatMap((id) => known.get(id) ?? []);
    return {
      ok: true,
      body: {
        owners: refs([author, ...(meta.coOwners ?? [])]),
        pendingOwners: meta.pendingCoOwners ?? [],
        collaborators: refs(meta.collaborators),
        pending: meta.pendingCollaborators ?? [],
        coAdmins: refs(meta.coAdmins),
        pendingCoAdmins: meta.pendingCoAdmins ?? [],
        invited: invites.map((person) => person.email),
        roleChanged: changes.map((person) => person.email),
      },
    };
  }

  /**
   * An owner (or admin) sets who works on this agent, and in which role. An owner saving
   * the list always stays an owner: they step down through Transfer, never by accident.
   */
  async function updateAgentCollaborators(req: ServerRequest, res: Response): Promise<Response> {
    const rawAgentId = (req.params as AgentUsageParams).agent_id;
    if (typeof rawAgentId !== 'string') {
      return res.status(400).json({ error: 'agent_id is required' });
    }
    const lists = parseRoleLists(req.body);
    if (lists == null) {
      return res.status(400).json({ error: 'userIds and emails must be arrays' });
    }
    const caller = req.user;
    if (caller == null) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    try {
      const { agent, admin } = await findAgentForCaller(caller, rawAgentId);
      if (!agent || agent.draftOf != null) {
        return res.status(404).json({ error: 'Agent not found' });
      }
      const owns = isOwner(caller, agent);
      if (!admin && !owns) {
        return res.status(403).json({ error: 'Only an owner can set roles' });
      }
      /** A tab from before co-owners sends no owner lists; it leaves owners as they are. */
      const body = req.body as Partial<Record<'ownerIds' | 'ownerEmails', unknown>>;
      const ownerIds = body.ownerIds === undefined ? ownersOf(agent) : lists.ownerIds;
      const ownerEmails =
        body.ownerEmails === undefined ? (agent.pendingCoOwners ?? []) : lists.ownerEmails;
      const result = await saveRoles(caller, agent, {
        ...lists,
        ownerIds: owns ? [String(caller._id), ...ownerIds] : ownerIds,
        ownerEmails,
      });
      return result.ok
        ? res.status(200).json(result.body)
        : res.status(result.status).json({ error: result.error });
    } catch (error) {
      logger.error('[adminUsage] updateAgentCollaborators error:', error);
      return res.status(500).json({ error: 'Failed to update collaborators' });
    }
  }

  /**
   * An owner hands the agent to one or more people with accounts, who become owners, and
   * stays an owner, becomes a co-admin or leaves. Everyone else keeps their role.
   */
  async function transferAgent(req: ServerRequest, res: Response): Promise<Response> {
    const rawAgentId = (req.params as AgentUsageParams).agent_id;
    if (typeof rawAgentId !== 'string') {
      return res.status(400).json({ error: 'agent_id is required' });
    }
    const userIds = parseCollaboratorIds(req.body);
    const me = (req.body as { me?: unknown } | undefined)?.me;
    const then = TRANSFER_ROLES.find((role) => role === me);
    if (userIds == null || userIds.length === 0 || then == null) {
      return res.status(400).json({ error: 'userIds and me are required' });
    }
    const caller = req.user;
    if (caller == null) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    try {
      const { agent } = await findAgentForCaller(caller, rawAgentId);
      if (!agent || agent.draftOf != null) {
        return res.status(404).json({ error: 'Agent not found' });
      }
      if (!isOwner(caller, agent)) {
        return res.status(403).json({ error: 'Only an owner can transfer this agent' });
      }
      const callerId = String(caller._id);
      const recipients = userIds.filter((id) => id !== callerId);
      const found = await findUserRefs(recipients);
      if (recipients.length === 0 || recipients.some((id) => !found.has(id))) {
        return res.status(400).json({ error: 'Pick people who have signed in to GiesChat' });
      }
      const others = (ids: string[] = []) =>
        ids.map(String).filter((id) => id !== callerId && !recipients.includes(id));
      const result = await saveRoles(caller, agent, {
        ownerIds: [
          ...recipients,
          ...others(ownersOf(agent)),
          ...(then === 'owner' ? [callerId] : []),
        ],
        coAdminIds: [...others(agent.coAdmins), ...(then === 'coAdmin' ? [callerId] : [])],
        userIds: others(agent.collaborators),
        ownerEmails: agent.pendingCoOwners ?? [],
        coAdminEmails: agent.pendingCoAdmins ?? [],
        emails: agent.pendingCollaborators ?? [],
      });
      return result.ok
        ? res.status(200).json(result.body)
        : res.status(result.status).json({ error: result.error });
    } catch (error) {
      logger.error('[adminUsage] transferAgent error:', error);
      return res.status(500).json({ error: 'Failed to transfer the agent' });
    }
  }

  const toDraftItem = (
    draft: IAgent,
    owners: Map<string, UserRef>,
    caller: IUser,
  ): AgentDraftItem => ({
    draft_id: draft.id,
    owner: owners.get(String(draft.author)) ?? { id: String(draft.author), name: '', email: '' },
    draftBase: draft.draftBase ?? 0,
    postedVersion: draft.postedVersion ?? null,
    updatedAt: (draft as IAgent & { updatedAt?: Date }).updatedAt?.toISOString() ?? null,
    mine: isAuthor(caller, draft),
    embed: toEmbedItem(draft.embed),
  });

  /** Owners see every open draft and the people lists; a co-admin every draft; a collaborator their own. */
  async function listAgentDrafts(req: ServerRequest, res: Response): Promise<Response> {
    const rawAgentId = (req.params as AgentUsageParams).agent_id;
    if (typeof rawAgentId !== 'string') {
      return res.status(400).json({ error: 'agent_id is required' });
    }
    const caller = req.user;
    if (caller == null) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    try {
      const { agent, admin } = await findAgentForCaller(caller, rawAgentId, AGENT_LIST_FIELDS);
      if (!agent || agent.draftOf != null) {
        return res.status(404).json({ error: 'Agent not found' });
      }
      const owner = admin || isOwner(caller, agent);
      const drafts = visibleDrafts(caller, agent, await findDraftsOf([agent.id]), admin);
      const collaboratorIds = owner ? (agent.collaborators ?? []) : [];
      const coAdminIds = owner ? (agent.coAdmins ?? []) : [];
      const ownerIds = owner ? ownersOf(agent) : [];
      const people = await findUserRefs([
        ...drafts.map((draft) => String(draft.author)),
        ...collaboratorIds,
        ...coAdminIds,
        ...ownerIds,
      ]);
      const refs = (ids: string[]) => ids.flatMap((id) => people.get(id) ?? []);
      return res.status(200).json({
        agent_id: agent.id,
        version: agent.versions?.length ?? 0,
        owners: refs(ownerIds),
        pendingOwners: owner ? (agent.pendingCoOwners ?? []) : [],
        collaborators: refs(collaboratorIds),
        pending: owner ? (agent.pendingCollaborators ?? []) : [],
        coAdmins: refs(coAdminIds),
        pendingCoAdmins: owner ? (agent.pendingCoAdmins ?? []) : [],
        drafts: drafts.map((draft) => toDraftItem(draft, people, caller)),
      });
    } catch (error) {
      logger.error('[adminUsage] listAgentDrafts error:', error);
      return res.status(500).json({ error: 'Failed to list drafts' });
    }
  }

  const DOCUMENT_FIELDS = {
    file_id: 1,
    user: 1,
    filename: 1,
    filepath: 1,
    type: 1,
    bytes: 1,
    text: 1,
    source: 1,
    context: 1,
    embedded: 1,
    metadata: 1,
  } as const;

  /**
   * Documents indexed for search are bound to the agent they were uploaded to, so an
   * agent built from another's fields gets its own copies of those; inline-only
   * documents stay shared. Best effort: when copying fails the ids stay shared and
   * the documents remain readable inline.
   */
  async function withOwnDocuments(
    req: ServerRequest,
    fields: Partial<DraftFields>,
    agentId: string,
    only?: string[],
  ): Promise<Partial<DraftFields>> {
    const context = fields.tool_resources?.context;
    const fileIds = context?.file_ids ?? [];
    const wanted = only == null ? fileIds : fileIds.filter((id) => only.includes(id));
    if (wanted.length === 0) {
      return fields;
    }
    const files = (await getFiles({ file_id: { $in: wanted } }, null, DOCUMENT_FIELDS)) ?? [];
    const searched = files.filter((file) => file.embedded === true);
    if (searched.length === 0) {
      return fields;
    }
    let copies: Map<string, string>;
    try {
      copies = await copyDocuments({ req, files: searched, agentId });
    } catch (error) {
      logger.warn(
        `[adminUsage] could not copy ${searched.length} document(s) to ${agentId}; they stay shared and inline-only`,
        error,
      );
      return fields;
    }
    const remap = (ids: string[] | undefined) => ids?.map((id) => copies.get(id) ?? id);
    const search = fields.tool_resources?.file_search;
    return {
      ...fields,
      tool_resources: {
        ...fields.tool_resources,
        context: { ...context, file_ids: remap(fileIds) },
        ...(search ? { file_search: { ...search, file_ids: remap(search.file_ids) } } : {}),
      },
    };
  }

  /**
   * Find-or-create the caller's draft. The clone is a real agent the caller owns, so
   * the builder, chat, documents and embed links work on it unchanged. The author and
   * co-admins are granted a view so the draft shows up in their chat agent list too.
   */
  async function openAgentDraft(req: ServerRequest, res: Response): Promise<Response> {
    const rawAgentId = (req.params as AgentUsageParams).agent_id;
    if (typeof rawAgentId !== 'string') {
      return res.status(400).json({ error: 'agent_id is required' });
    }
    const caller = req.user;
    if (caller == null) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    try {
      const [scoped] = await findScopedAgents(caller, rawAgentId);
      if (!scoped || scoped.draftOf != null) {
        return res.status(404).json({ error: 'Agent not found' });
      }
      const mine = visibleDrafts(caller, scoped, await findDraftsOf([scoped.id])).find((draft) =>
        isAuthor(caller, draft),
      );
      if (mine) {
        return res.status(200).json({ draft_id: mine.id, created: false });
      }
      const production = await getAgent({ id: scoped.id });
      if (!production) {
        return res.status(404).json({ error: 'Agent not found' });
      }
      const callerId = String(caller._id);
      const draftId = createAgentId();
      const draft = await createAgent({
        ...(await withOwnDocuments(req, pickDraftFields(production), draftId)),
        id: draftId,
        author: callerId,
        createdVia: DASHBOARD_ORIGIN,
        draftOf: production.id,
        draftBase: production.versions?.length ?? 0,
      });
      const reviewers = [...ownersOf(production), ...(production.coAdmins ?? [])].filter(
        (userId) => userId !== callerId,
      );
      await Promise.all([
        grantAgentAccess({
          userId: callerId,
          agentDbId: draft._id as Types.ObjectId,
          role: 'owner',
        }),
        ...reviewers.map((userId) =>
          grantAgentAccess({
            userId,
            agentDbId: draft._id as Types.ObjectId,
            role: 'viewer',
          }),
        ),
      ]);
      return res.status(200).json({ draft_id: draft.id, created: true });
    } catch (error) {
      logger.error('[adminUsage] openAgentDraft error:', error);
      return res.status(500).json({ error: 'Failed to open draft' });
    }
  }

  /**
   * Author or co-admin. Posting replaces production's copyable fields with the draft's and
   * records a version through the normal update path, so version history keeps the
   * old production. Search-indexed documents are copied to production first, since
   * their index is bound to the draft's id.
   */
  async function postAgentDraft(req: ServerRequest, res: Response): Promise<Response> {
    const { agent_id: rawAgentId, draft_id: rawDraftId } = req.params as DraftParams;
    if (typeof rawAgentId !== 'string' || typeof rawDraftId !== 'string') {
      return res.status(400).json({ error: 'agent_id and draft_id are required' });
    }
    const caller = req.user;
    if (caller == null) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    try {
      const { agent: scoped, admin } = await findAgentForCaller(caller, rawAgentId);
      if (!scoped || scoped.draftOf != null) {
        return res.status(404).json({ error: 'Agent not found' });
      }
      if (!admin && !canManage(caller, scoped)) {
        return res
          .status(403)
          .json({ error: 'Only the author or a co-admin can post a draft to production' });
      }
      const draft = await getAgent({ id: rawDraftId, draftOf: scoped.id });
      if (!draft) {
        return res.status(404).json({ error: 'Draft not found' });
      }
      if (draft.postedVersion != null) {
        return res.status(409).json({ error: 'Draft already posted' });
      }
      const fields = await withOwnDocuments(req, pickDraftFields(draft), scoped.id);
      const updated = await updateAgent({ id: scoped.id }, fields, {
        updatingUserId: String(caller._id),
      });
      if (!updated) {
        return res.status(404).json({ error: 'Agent not found' });
      }
      const version = updated.versions?.length ?? 0;
      await setAgentMeta(draft.id, { postedVersion: version });
      return res.status(200).json({ agent_id: scoped.id, version });
    } catch (error) {
      logger.error('[adminUsage] postAgentDraft error:', error);
      return res.status(500).json({ error: 'Failed to post draft' });
    }
  }

  /** Copies of one file share its stored path, so the path (or a website's address) is its identity. */
  async function describeDocuments(
    sides: Partial<DraftFields>[],
  ): Promise<Map<string, DraftDocument>> {
    const ids = [
      ...new Set(
        sides.flatMap((side) =>
          Object.values(side.tool_resources ?? {}).flatMap((resource) => resource?.file_ids ?? []),
        ),
      ),
    ];
    if (ids.length === 0) {
      return new Map();
    }
    const files =
      (await getFiles({ file_id: { $in: ids } }, null, {
        file_id: 1,
        filename: 1,
        filepath: 1,
        metadata: 1,
      })) ?? [];
    return new Map(
      files.map((file) => [
        file.file_id,
        {
          key:
            file.metadata?.sourceUrl ??
            (file.filepath && file.filepath !== 'text' ? file.filepath : file.file_id),
          name: file.filename,
        },
      ]),
    );
  }

  interface DraftUpdateContext {
    draft: IAgent;
    from: number;
    to: number;
    plan: DraftUpdatePlan;
  }

  /**
   * The draft's owner only, on an open draft of an agent in their scope. Answers the error
   * itself and returns `null`, so both handlers stay flat. The merge base is production's
   * own snapshot at the version the draft is based on.
   */
  async function loadDraftUpdate(
    req: ServerRequest,
    res: Response,
  ): Promise<DraftUpdateContext | null> {
    const { agent_id: rawAgentId, draft_id: rawDraftId } = req.params as DraftParams;
    if (typeof rawAgentId !== 'string' || typeof rawDraftId !== 'string') {
      res.status(400).json({ error: 'agent_id and draft_id are required' });
      return null;
    }
    const caller = req.user;
    if (caller == null) {
      res.status(401).json({ error: 'Unauthorized' });
      return null;
    }
    const [scoped] = await findScopedAgents(caller, rawAgentId);
    if (!scoped || scoped.draftOf != null) {
      res.status(404).json({ error: 'Agent not found' });
      return null;
    }
    const [production, draft] = await Promise.all([
      getAgent({ id: scoped.id }),
      getAgent({ id: rawDraftId, draftOf: scoped.id }),
    ]);
    if (!production || !draft) {
      res.status(404).json({ error: 'Draft not found' });
      return null;
    }
    if (!isAuthor(caller, draft)) {
      res.status(403).json({ error: "Only the draft's owner can update it" });
      return null;
    }
    if (draft.postedVersion != null) {
      res.status(409).json({ error: 'Draft already posted' });
      return null;
    }
    const from = draft.draftBase ?? 0;
    const to = production.versions?.length ?? 0;
    const snapshot = production.versions?.[from - 1];
    if (snapshot == null) {
      res.status(409).json({ error: 'no_base' });
      return null;
    }
    const base = pickDraftFields(snapshot as IAgent);
    const mine = pickDraftFields(draft);
    const theirs = pickDraftFields(production);
    const documents = await describeDocuments([base, mine, theirs]);
    const plan = planDraftUpdate({ fields: DRAFT_FIELDS_TO_COPY, base, mine, theirs, documents });
    return { draft, from, to, plan };
  }

  /** What updating would bring in, keep and ask about. Writes nothing. */
  async function previewDraftUpdate(req: ServerRequest, res: Response): Promise<Response> {
    try {
      const context = await loadDraftUpdate(req, res);
      if (context == null) {
        return res;
      }
      const { from, to, plan } = context;
      const body: AdminDraftUpdatePreview = {
        from,
        to,
        changes: plan.changes,
        conflicts: plan.conflicts,
      };
      return res.status(200).json(body);
    } catch (error) {
      logger.error('[adminUsage] previewDraftUpdate error:', error);
      return res.status(500).json({ error: 'Failed to preview the update' });
    }
  }

  /**
   * Rebuilds the merge (the client sends picks, never content), writes it onto the draft as
   * one version, and moves `draftBase` to production's current count. A `to` that no longer
   * matches means production moved since the preview, so nothing is written.
   */
  async function updateAgentDraft(req: ServerRequest, res: Response): Promise<Response> {
    const request = parseDraftUpdateBody(req.body);
    if (request == null) {
      return res.status(400).json({ error: 'to and choices are required' });
    }
    try {
      const context = await loadDraftUpdate(req, res);
      if (context == null) {
        return res;
      }
      const { draft, to, plan } = context;
      if (request.to !== to) {
        return res.status(409).json({ error: 'production_changed', to });
      }
      const resolved = plan.resolve(request.choices);
      if (resolved == null) {
        return res.status(400).json({ error: 'unresolved_conflicts' });
      }
      const fields = await withOwnDocuments(req, resolved, draft.id, plan.incomingDocuments);
      if (Object.keys(fields).length > 0) {
        await updateAgent({ id: draft.id }, fields, {
          updatingUserId: String(req.user?._id),
        });
      }
      await setAgentMeta(draft.id, { draftBase: to });
      return res.status(200).json({ draft_id: draft.id, draftBase: to });
    } catch (error) {
      logger.error('[adminUsage] updateAgentDraft error:', error);
      return res.status(500).json({ error: 'Failed to update the draft' });
    }
  }

  /**
   * Answers the same sample questions with two models, using the agent's instructions
   * (as typed, saved or not) and its documents the way a real run does: inline text for
   * one document, retrieved passages for two or more. Writes nothing, so tests never
   * reach conversations or analytics. Without `agent_id` it is instructions only.
   */
  async function testAgentModels(req: ServerRequest, res: Response): Promise<Response> {
    const caller = req.user;
    if (caller == null) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    try {
      const [endpoints, tester, admin] = await Promise.all([
        resolveModelTestEndpoints(),
        isTester(caller),
        isAgentAdmin(caller),
      ]);
      if (endpoints.length === 0) {
        return res.status(503).json({ error: 'No models are configured for testing' });
      }
      /** The builder's rules: admin-only providers for admins and testers, test models for testers. */
      const offered = endpoints
        .filter((endpoint) => admin || tester || !ADMIN_ONLY_PROVIDERS.has(endpoint.provider))
        .map((endpoint) =>
          tester
            ? endpoint
            : { ...endpoint, models: endpoint.models.filter((model) => !TEST_MODELS.has(model)) },
        );
      const input = parseModelTestBody(req.body, offered);
      if (typeof input === 'string') {
        return res.status(400).json({ error: input });
      }
      let inlineContext = '';
      let searchable: IMongoFile[] = [];
      let agentId = '';
      if (input.agentId != null) {
        const { agent: scoped } = await findAgentForCaller(caller, input.agentId);
        const agent = scoped ? await getAgent({ id: scoped.id }) : null;
        if (!agent) {
          return res.status(404).json({ error: 'Agent not found' });
        }
        agentId = agent.id;
        const fileIds = agent.tool_resources?.context?.file_ids ?? [];
        const files =
          fileIds.length > 0
            ? ((await getFiles({ file_id: { $in: fileIds } }, null, {
                file_id: 1,
                filename: 1,
                source: 1,
                text: 1,
                embedded: 1,
              })) ?? [])
            : [];
        const documents = splitAgentDocuments(files);
        searchable = documents.searchable;
        inlineContext =
          (await extractFileContext({
            attachments: documents.inline,
            req,
            tokenCountFn: (text) => countTokens(text),
          })) ?? '';
      }
      const searchIds = searchable.map((file) => file.file_id);
      const results = await runModelTest({
        input,
        inlineContext,
        passagesFor: (query) =>
          searchIds.length > 0
            ? searchDocuments({ userId: String(caller._id), agentId, fileIds: searchIds, query })
            : Promise.resolve(''),
        ask: (endpoint, model, system, question) =>
          askTestModel({ endpoint, model, system, question }),
      });
      return res.status(200).json({ results });
    } catch (error) {
      logger.error('[adminUsage] testAgentModels error:', error);
      return res.status(500).json({ error: 'Failed to run the model test' });
    }
  }

  /** The text of an agent's documents and website copies; `null` when it is outside scope. */
  async function loadAgentDocuments(caller: IUser, agentId: string): Promise<IMongoFile[] | null> {
    const { agent: scoped } = await findAgentForCaller(caller, agentId);
    const agent = scoped ? await getAgent({ id: scoped.id }) : null;
    if (!agent) {
      return null;
    }
    const fileIds = agent.tool_resources?.context?.file_ids ?? [];
    return fileIds.length > 0
      ? ((await getFiles({ file_id: { $in: fileIds } }, null, { filename: 1, text: 1 })) ?? [])
      : [];
  }

  /**
   * The prompt builder: `questions` asks what the description leaves open, `write` writes or
   * revises the instructions. Both read the agent's documents and write nothing.
   */
  async function promptBuilder(
    step: BuilderStep,
    req: ServerRequest,
    res: Response,
  ): Promise<Response> {
    const caller = req.user;
    if (caller == null) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const input = parseBuilderBody(req.body, step);
    if (typeof input === 'string') {
      return res.status(400).json({ error: input });
    }
    try {
      const llm = await resolveTopicsModel();
      if (llm == null) {
        return res.status(503).json({ error: 'No model is configured for the prompt builder' });
      }
      const files = input.agentId ? await loadAgentDocuments(caller, input.agentId) : [];
      if (files == null) {
        return res.status(404).json({ error: 'Agent not found' });
      }
      const { prompt, documents } = buildBuilderPrompt(input, files);
      if (step === 'questions') {
        const raw = await askJsonModel(llm, BUILDER_QUESTIONS_SYSTEM_PROMPT, prompt);
        return res.status(200).json({ questions: parseBuilderQuestions(raw), documents });
      }
      const raw = await askJsonModel(llm, BUILDER_WRITE_SYSTEM_PROMPT, prompt);
      return res.status(200).json({ instructions: parseBuilderInstructions(raw), documents });
    } catch (error) {
      logger.error(`[adminUsage] promptBuilder ${step} error:`, error);
      return res.status(502).json({ error: 'The prompt builder could not reach the model' });
    }
  }

  /**
   * Drafts suggested questions from the form's instructions (saved or not) and the
   * agent's saved documents. Writes nothing: they only fill the builder until Save.
   */
  async function suggestQuestions(req: ServerRequest, res: Response): Promise<Response> {
    const caller = req.user;
    if (caller == null) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const body = (req.body ?? {}) as Partial<AdminSuggestQuestionsRequest>;
    const text = (value: unknown) => (typeof value === 'string' ? value : '');
    try {
      const llm = await resolveTopicsModel();
      if (llm == null) {
        return res.status(503).json({ error: 'No model is configured for suggesting questions' });
      }
      const agentId = text(body.agent_id);
      const files = agentId ? await loadAgentDocuments(caller, agentId) : [];
      if (files == null) {
        return res.status(404).json({ error: 'Agent not found' });
      }
      const instructions = text(body.instructions);
      const { prompt, documents } = buildQuestionsPrompt({
        name: text(body.name),
        description: text(body.description),
        instructions,
        documents: files,
      });
      if (!instructions.trim() && documents === 0) {
        return res.status(400).json({ error: 'Add instructions or documents first' });
      }
      const test = body.purpose === 'test';
      const raw = await askJsonModel(
        llm,
        test ? TEST_QUESTIONS_SYSTEM_PROMPT : QUESTIONS_SYSTEM_PROMPT,
        prompt,
      );
      const questions = parseQuestions(
        raw,
        test ? { count: MODEL_TEST_MAX_QUESTIONS, maxLength: MODEL_TEST_QUESTION_MAX } : undefined,
      );
      return res.status(200).json({ questions, documents });
    } catch (error) {
      logger.error('[adminUsage] suggestQuestions error:', error);
      return res.status(502).json({ error: 'Could not generate questions' });
    }
  }

  const readUrl = (body: unknown): string | null => {
    const url = (body as { url?: unknown } | null)?.url;
    return typeof url === 'string' && url.trim() ? url : null;
  };

  function websiteFailure(res: Response, error: unknown, action: string): Response {
    if (error instanceof WebsiteError) {
      return res.status(400).json({ error: error.code });
    }
    logger.error(`[adminUsage] ${action} error:`, error);
    return res.status(500).json({ error: 'failed' });
  }

  /** Test: the same crawl and Luna cleanup as Add, stored nowhere. Needs no agent, so it works before Create. */
  async function previewWebsite(req: ServerRequest, res: Response): Promise<Response> {
    if (req.user == null) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const url = readUrl(req.body);
    if (url == null) {
      return res.status(400).json({ error: 'invalid_url' });
    }
    try {
      const crawl = await crawlWebsite(url);
      const pages = await cleanWebsitePages(crawl.pages);
      return res.status(200).json({ url: crawl.url, pages, skipped: crawl.skipped });
    } catch (error) {
      return websiteFailure(res, error, 'previewWebsite');
    }
  }

  /** Add or Refresh: one saved copy per address per agent, inside the usage scope. */
  async function saveAgentWebsite(req: ServerRequest, res: Response): Promise<Response> {
    const rawAgentId = (req.params as AgentUsageParams).agent_id;
    if (typeof rawAgentId !== 'string') {
      return res.status(400).json({ error: 'agent_id is required' });
    }
    const caller = req.user;
    if (caller == null) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const url = readUrl(req.body);
    if (url == null) {
      return res.status(400).json({ error: 'invalid_url' });
    }
    try {
      const { agent: scoped, admin } = await findAgentForCaller(caller, rawAgentId);
      const agent = scoped ? await getAgent({ id: scoped.id }) : null;
      if (!agent) {
        return res.status(404).json({ error: 'Agent not found' });
      }
      if (
        !admin &&
        isCollaborator(caller, agent) &&
        !(await holdsAgent(caller, agent, PermissionBits.EDIT))
      ) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const crawl = await crawlWebsite(url);
      if (crawl.pages.length === 0) {
        return res.status(422).json({ error: 'empty', skipped: crawl.skipped });
      }
      const fileIds = agent.tool_resources?.context?.file_ids ?? [];
      const previous =
        fileIds.length > 0
          ? ((await getFiles({ file_id: { $in: fileIds }, 'metadata.sourceUrl': crawl.url }, null, {
              text: 0,
            })) ?? [])
          : [];
      const file = await replaceWebsiteCopy({
        userId: String(caller._id),
        agentId: agent.id,
        crawl,
        previous,
      });
      return res.status(200).json({ website: toWebsiteItem(file) });
    } catch (error) {
      return websiteFailure(res, error, 'saveAgentWebsite');
    }
  }

  return {
    testAgentModels,
    suggestQuestions,
    builderQuestions: (req: ServerRequest, res: Response) => promptBuilder('questions', req, res),
    builderWrite: (req: ServerRequest, res: Response) => promptBuilder('write', req, res),
    previewWebsite,
    saveAgentWebsite,
    listAgentUsage: listAgentUsageHandler,
    updateAgentEmbed,
    revokeAgentEmbed,
    openAgentChat,
    updateAgentCollaborators,
    transferAgent,
    listAgentDrafts,
    openAgentDraft,
    postAgentDraft,
    previewDraftUpdate,
    updateAgentDraft,
    listAgentStudentUsage: listAgentStudentUsageHandler,
    listAgentAnalytics: listAgentAnalyticsHandler,
    listAgentTopics: listAgentTopicsHandler,
    getDashboardLayout: getDashboardLayoutHandler,
    updateDashboardLayout: updateDashboardLayoutHandler,
    getWeeklyDigest: getWeeklyDigestHandler,
    updateWeeklyDigest: updateWeeklyDigestHandler,
  };
}
