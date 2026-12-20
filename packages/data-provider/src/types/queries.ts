import type { InfiniteData } from '@tanstack/react-query';
import type * as p from '../accessPermissions';
import type * as a from '../types/agents';
import type * as s from '../schemas';
import type * as t from '../types';
import type { ReviewPick, ReviewReason } from '../review';
import type { AdminDashboardPanel } from '../dashboard';
import type { AgentAvatar } from './assistants';

export type Conversation = {
  id: string;
  createdAt: number;
  participants: string[];
  lastMessage: string;
  conversations: s.TConversation[];
};

export type ConversationListParams = {
  cursor?: string;
  isArchived?: boolean;
  sortBy?: 'title' | 'createdAt' | 'updatedAt';
  sortDirection?: 'asc' | 'desc';
  tags?: string[];
  search?: string;
  projectId?: string;
};

export type MinimalConversation = Pick<
  s.TConversation,
  'conversationId' | 'endpoint' | 'title' | 'createdAt' | 'updatedAt' | 'user' | 'chatProjectId'
>;

export type ConversationListResponse = {
  conversations: MinimalConversation[];
  nextCursor: string | null;
};

export type ConversationData = InfiniteData<ConversationListResponse>;
export type ConversationUpdater = (
  data: ConversationData,
  conversation: s.TConversation,
) => ConversationData;

export type ProjectListParams = {
  cursor?: string;
  limit?: number;
  sortBy?: 'name' | 'createdAt' | 'lastConversationAt';
  sortDirection?: 'asc' | 'desc';
  search?: string;
};

export type ProjectListResponse = {
  projects: t.TChatProject[];
  nextCursor: string | null;
};

export type ProjectData = InfiniteData<ProjectListResponse>;

/* Messages */
export type MessagesListParams = {
  cursor?: string | null;
  sortBy?: 'endpoint' | 'createdAt' | 'updatedAt';
  sortDirection?: 'asc' | 'desc';
  pageSize?: number;
  conversationId?: string;
  messageId?: string;
  search?: string;
};

export type MessagesListResponse = {
  messages: s.TMessage[];
  nextCursor: string | null;
};

/* Shared Links */
export type SharedMessagesResponse = Omit<s.TSharedLink, 'messages'> & {
  messages: s.TMessage[];
};

export interface SharedLinksListParams {
  pageSize: number;
  sortBy: 'title' | 'createdAt';
  sortDirection: 'asc' | 'desc';
  search?: string;
  cursor?: string;
}

export type SharedLinkItem = {
  shareId: string;
  title: string;
  createdAt: Date;
  conversationId: string;
};

export interface SharedLinksResponse {
  links: SharedLinkItem[];
  nextCursor: string | null;
  hasNextPage: boolean;
}

export interface SharedLinkQueryData {
  pages: SharedLinksResponse[];
  pageParams: (string | null)[];
}

export type AllPromptGroupsFilterRequest = {
  category: string;
  pageNumber: string;
  pageSize: string | number;
  before?: string | null;
  after?: string | null;
  order?: 'asc' | 'desc';
  name?: string;
  author?: string;
};

export type AllPromptGroupsResponse = t.TPromptGroup[];

export type ConversationTagsResponse = s.TConversationTag[];

/* MCP Types */
export type MCPTool = {
  name: string;
  pluginKey: string;
  description: string;
};

export type MCPServer = {
  name: string;
  icon: string;
  authenticated: boolean;
  authConfig: s.TPluginAuthConfig[];
  tools: MCPTool[];
};

export type MCPServersResponse = {
  servers: Record<string, MCPServer>;
};

export type VerifyToolAuthParams = { toolId: string };
export type VerifyToolAuthResponse = {
  authenticated: boolean;
  message?: string | s.AuthType;
  authTypes?: [string, s.AuthType][];
};

export type GetToolCallParams = { conversationId: string };
export type ToolCallResults = a.ToolCallResult[];

/* Memories */
export type TUserMemory = {
  key: string;
  value: string;
  updated_at: string;
  tokenCount?: number;
  /** Agent partition this memory belongs to; absent = shared personal pool */
  agentId?: string;
  /** Display name of the partition's agent, resolved server-side when available */
  agentName?: string;
};

export type MemoriesResponse = {
  memories: TUserMemory[];
  totalTokens: number;
  tokenLimit: number | null;
  usagePercentage: number | null;
};

export type PrincipalSearchParams = {
  q: string;
  limit?: number;
  types?: Array<p.PrincipalType.USER | p.PrincipalType.GROUP | p.PrincipalType.ROLE>;
};

export type PrincipalSearchResponse = {
  query: string;
  limit: number;
  types?: Array<p.PrincipalType.USER | p.PrincipalType.GROUP | p.PrincipalType.ROLE>;
  results: p.TPrincipalSearchResult[];
  count: number;
  sources: {
    local: number;
    entra: number;
  };
};

export type AccessRole = {
  accessRoleId: p.AccessRoleIds;
  name: string;
  description: string;
  permBits: number;
};

export type AccessRolesResponse = AccessRole[];

export type ListRolesResponse = {
  roles: Array<{ _id?: string; name: string; description?: string }>;
  total: number;
  limit: number;
  offset?: number;
};

/**
 * Capabilities held by the calling user, with implications already expanded.
 * The endpoint is gated by `access:admin`, so a 403 means the caller holds none.
 */
export type AdminEffectiveCapabilitiesResponse = {
  capabilities: string[];
};

export type AdminGroupListParams = {
  search?: string;
  source?: string;
  limit?: number;
  offset?: number;
};

/** A group as returned by the admin groups endpoint; a "class" in professor-facing UI. */
export type AdminGroup = {
  _id: string;
  name: string;
  description?: string;
  source?: string;
  memberIds?: string[];
};

export type AdminGroupListResponse = {
  groups: AdminGroup[];
  total: number;
  limit: number;
  offset: number;
};

/** Shared filters for the admin usage endpoints; all are optional and unset means unfiltered. */
export type AdminUsageParams = {
  /** Restrict activity to members of this group. */
  groupId?: string;
  /** Only count activity from the last `days` days. */
  days?: number;
  /** `gieschat`, `embed`, `api`, or one API key's id. Read by the analytics and topics endpoints. */
  source?: string;
  /** One agent in scope. Read by the analytics and topics endpoints; absent means all of them. */
  agentId?: string;
  /** `admin` lists every owner's dashboard agents; 403 without `manage:agents`. */
  view?: AdminDashboardView;
};

/** The Admin tab of the agent dashboard; `undefined` is the caller's own agents. */
export type AdminDashboardView = 'admin';

export type AdminAgentApiKey = {
  id: string;
  agentId: string;
  name: string;
  /** First characters of the key, for recognising it; the key itself is never stored. */
  keyPrefix: string;
  /**
   * `manage`: edits and reads this agent from a script, never chats. `site`: an older key that
   * lets a course site chat as signed-in students; still honoured, no longer made.
   */
  kind: 'manage' | 'site';
  /** Site keys only: the site's Entra app (client) id. Empty on management keys. */
  audience: string;
  lastUsedAt: string | null;
  requestCount: number;
  createdAt: string;
};

export type AdminApiKeysResponse = { keys: AdminAgentApiKey[] };

export type AdminApiKeyCreateParams = { name: string };

/** `key` is the full secret. It is returned here, once, and never again. */
export type AdminApiKeyCreateResponse = { key: string; apiKey: AdminAgentApiKey };

/** An agent an app key made, with its usage in the chosen window. */
export type AppKeyAgent = {
  id: string;
  name: string;
  model: string;
  /** Documents the agent uses (the builder's Documents, the app's uploads and website copies). */
  documents: number;
  tokensIn: number;
  tokensOut: number;
  conversations: number;
};

/** One app key in the API keys panel; usage covers the chosen window, `tokensToday` the cap's day. */
export type AppKey = {
  id: string;
  name: string;
  keyPrefix: string;
  /** The site's Entra app id: users sign in with Illinois. `null`: anyone may use the app. */
  audience: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  /** The caller's own key; only the owner edits a key, admins regenerate and revoke any. */
  mine: boolean;
  /** Set in the admin view: whose key this is. */
  owner?: { id: string; name: string };
  dailyTokenCap: number;
  capIsDefault: boolean;
  tokensToday: number;
  tokensIn: number;
  tokensOut: number;
  conversations: number;
  users: number;
  agents: AppKeyAgent[];
};

export type AppKeysParams = { days?: 7 | 30 | 90; view?: 'admin' };

export type AppKeysResponse = {
  keys: AppKey[];
  /** `false` when token transactions are switched off, so usage cannot be counted. */
  usageAvailable: boolean;
  defaultDailyTokenCap: number;
  isAdmin: boolean;
};

export type AppKeyCreateParams = { name: string; audience: string | null };

/** `key` is the full secret. It is returned here, once, and never again. */
export type AppKeySecretResponse = { key: string; appKey: AppKey };

export type AppKeyRegenerateResponse = { key: string; keyPrefix: string };

/** Activity counters common to every admin usage row. */
export type AdminUsageCounts = {
  conversationCount: number;
  messageCount: number;
  /** ISO 8601 timestamp of the most recent activity, or `null` when there is none. */
  lastActivity: string | null;
};

export type AdminAgentUsage = AdminUsageCounts & {
  agent_id: string;
  name: string;
  /** Identity for the dashboard's card strip; `null` when the agent has none set. */
  description: string | null;
  avatar: AgentAvatar | null;
  category: string | null;
  /** Free-text course label. Display only. */
  course: string | null;
  /** Distinct users who have used the agent within the requested window. */
  userCount: number;
  /** Whether the caller holds DELETE on this agent. EDIT scope alone does not imply it. */
  canDelete: boolean;
  /** Live embed settings, or `null` when the agent is not embeddable without login. */
  embed: AgentEmbed | null;
  /** Production version students run — the count of saved versions. */
  version: number;
  /** The caller authored this agent, or acts as an admin in the Admin view: they alone set people's roles and delete it. */
  isAuthor: boolean;
  /** The caller runs this agent with the author: edits production and posts drafts. */
  isCoAdmin: boolean;
  /** The caller is a named collaborator: drafts and tests, never edits production. */
  isCollaborator: boolean;
  /** Unposted drafts visible to the caller. */
  draftCount: number;
  /** Who built it; filled in the Admin view only. `null` there means the account is gone. */
  owner: AdminUserRef | null;
  /** On while the agent's people can read transcripts; `null` when off. */
  transcripts: AdminAgentTranscripts | null;
};

export type AdminAgentTranscripts = {
  enabled: boolean;
  /** When the switch was last turned on: only conversations started since are readable. */
  since: string;
};

export type AdminAgentTranscriptsResponse = { transcripts: AdminAgentTranscripts | null };

/** Where a conversation happened: GiesChat itself, an embedded link, or a course site's API key. */
export type AdminTranscriptSource = 'gieschat' | 'embed' | 'api';

export type AdminTranscriptConversation = {
  conversationId: string;
  title: string | null;
  student: { userId: string; name: string; email: string };
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  source: AdminTranscriptSource;
  apiKeyName: string | null;
};

export type AdminTranscriptListParams = { userId?: string; cursor?: string };

export type AdminTranscriptListResponse = {
  conversations: AdminTranscriptConversation[];
  /** Pass back as `cursor` for older conversations; `null` on the last page. */
  nextCursor: string | null;
};

/** One message as the student saw it: reasoning and tool calls are never included. */
export type AdminTranscriptMessage = {
  messageId: string;
  isCreatedByUser: boolean;
  sender: string;
  createdAt: string;
  text: string;
  error: boolean;
};

export type AdminTranscriptResponse = {
  conversation: AdminTranscriptConversation;
  messages: AdminTranscriptMessage[];
};

export type AgentEmbedAudience = 'public' | 'illinois';
export type AgentEmbedTheme = 'light' | 'dark';

export type AgentEmbed = {
  /** The link credential: `/embed/<key>`. */
  key: string;
  audience: AgentEmbedAudience;
  /** Shown as the agent's first message in every new embedded chat; `null` = agent stays silent. */
  greeting: string | null;
  theme: AgentEmbedTheme;
};

export type AgentEmbedSettings = {
  audience: AgentEmbedAudience;
  greeting: string | null;
  theme: AgentEmbedTheme;
};

export type AdminAgentEmbedResponse = {
  embed: AgentEmbed | null;
};

/** `granted` is true when the admin had no access and was just given viewer access. */
export type AdminAgentChatAccessResponse = {
  granted: boolean;
};

export type AdminUserRef = { id: string; name: string; email: string };

export type AdminAgentDraft = {
  draft_id: string;
  owner: AdminUserRef;
  /** Production's version count when the draft was cloned. */
  draftBase: number;
  /** The production version it became, or `null` while open. */
  postedVersion: number | null;
  updatedAt: string | null;
  mine: boolean;
  /** The draft's test link settings, minted through the embed endpoints on the draft id. */
  embed: AgentEmbed | null;
};

export type AdminAgentDraftsResponse = {
  agent_id: string;
  version: number;
  /** Every owner, the author first; empty unless the caller is an owner. */
  owners: AdminUserRef[];
  /** Invited owner addresses with no account yet; empty unless the caller is an owner. */
  pendingOwners: string[];
  /** Empty unless the caller is an owner. */
  collaborators: AdminUserRef[];
  /** Invited addresses with no account yet; empty unless the caller is the author. */
  pending: string[];
  /** Empty unless the caller is the author. */
  coAdmins: AdminUserRef[];
  /** Invited co-admin addresses with no account yet; empty unless the caller is the author. */
  pendingCoAdmins: string[];
  drafts: AdminAgentDraft[];
};

/** A person's role on one class agent. Every owner has the same powers. */
export type AdminAgentRole = 'owner' | 'coAdmin' | 'collaborator';

export type AdminAgentPeople = {
  /** Account ids, by role. Someone listed twice keeps the higher role. */
  ownerIds?: string[];
  coAdminIds?: string[];
  userIds: string[];
  /** Invited @illinois.edu addresses, by role. */
  ownerEmails?: string[];
  coAdminEmails?: string[];
  emails: string[];
};

/** What the person handing an agent over becomes. */
export type AdminTransferRole = 'owner' | 'coAdmin' | 'leave';

export type AdminTransferAgent = {
  /** People with GiesChat accounts, who become owners. */
  userIds: string[];
  me: AdminTransferRole;
};

export type AdminCollaboratorsResponse = {
  /** Every owner, the author first. */
  owners: AdminUserRef[];
  pendingOwners: string[];
  collaborators: AdminUserRef[];
  /** Invited addresses still waiting for a first sign-in. */
  pending: string[];
  coAdmins: AdminUserRef[];
  pendingCoAdmins: string[];
  /** Newly added addresses that were sent an invite by this request. */
  invited: string[];
  /** Existing people whose role changed and who were told so by email. */
  roleChanged: string[];
};
export type AdminOpenDraftResponse = { draft_id: string; created: boolean };
export type AdminPostDraftResponse = { agent_id: string; version: number };

/** Where a field's new value comes from when a draft is brought up to date. */
export type AdminDraftChangeSource = 'production' | 'draft';

/** One field that differs from the version the draft started from, and needs no choice. */
export type AdminDraftChange = {
  field: string;
  from: AdminDraftChangeSource;
  /** The value at the shared starting version; `null` when `after` lists added lines or documents. */
  before: string | null;
  after: string;
};

/** A field (or, for instructions, one block of lines) both sides changed differently. */
export type AdminDraftConflict = {
  /** The field name, or `instructions:<n>` for the nth clashing block of lines. */
  id: string;
  field: string;
  /** Instructions only: the unchanged line just above the clash. */
  context: string | null;
  mine: string;
  theirs: string;
};

export type AdminDraftUpdatePreview = {
  /** Production's version count the draft is based on. */
  from: number;
  /** Production's version count now. */
  to: number;
  changes: AdminDraftChange[];
  conflicts: AdminDraftConflict[];
};

export type AdminDraftChoice = 'mine' | 'theirs';

export type AdminDraftUpdateRequest = {
  /** The `to` the preview showed; a mismatch means production moved again. */
  to: number;
  /** One pick per conflict id. */
  choices: Record<string, AdminDraftChoice>;
};

export type AdminDraftUpdateResponse = { draft_id: string; draftBase: number };

export type EmbedSessionAgent = {
  id: string;
  name: string;
  avatar: AgentAvatar | null;
  audience: AgentEmbedAudience;
  greeting: string | null;
  theme: AgentEmbedTheme;
};

export type EmbedSessionResponse = {
  agent: EmbedSessionAgent;
  /** `null` when the agent is Illinois-only and the visitor has not signed in yet. */
  token: string | null;
  user: { id: string; name: string; provider: string; embedAgentId: string | null } | null;
};

export type AdminAgentUsageResponse = {
  agents: AdminAgentUsage[];
};

export type AdminStudentUsage = AdminUsageCounts & {
  userId: string;
  name: string;
  email: string;
};

export type AdminAgentStudentUsageResponse = {
  agent_id: string;
  students: AdminStudentUsage[];
};

export type AdminAnalyticsBucket = {
  label: string;
  count: number;
};

export type AdminAnalyticsDailyPoint = {
  /** UTC date, `YYYY-MM-DD`. */
  date: string;
  conversationCount: number;
};

/** Class-wide activity for the dashboard's analytics section. Identifies no student. */
export type AdminAnalyticsResponse = {
  activeStudents: number;
  /** Class roster size; equals `activeStudents` when no class filter is applied. */
  enrolledStudents: number;
  conversationCount: number;
  medianTurns: number;
  /** Share of active students seen on two or more distinct days, 0–1. */
  returnRate: number;
  dailyActivity: AdminAnalyticsDailyPoint[];
  /** Conversations per student: "1", "2–4", "5–9", "10+". */
  reachBuckets: AdminAnalyticsBucket[];
  /** Turns per conversation: "1", "2", "3", "4–5", "6–9", "10+". */
  depthBuckets: AdminAnalyticsBucket[];
  /** Share of conversations that ended after one turn, 0–1. */
  oneTurnShare: number;
  /** Share of assistant messages that errored, 0–1. */
  errorRate: number;
};

/** What students ask: labels and counts only, from a sample of recent student messages. */
export type AdminTopicsResponse = {
  topics: { label: string; count: number }[];
  /** How many student messages the model grouped; 0 means none in the window. */
  sampleSize: number;
};

/** Two models, the same sample questions, the agent's instructions and documents. */
export type AdminModelTestRequest = {
  /** Omitted for an agent not created yet: instructions only, no documents. */
  agent_id?: string;
  /** The form's current instructions, so unsaved edits are tested too. */
  instructions: string;
  models: [string, string];
  /** Each side's provider (`Azure OpenAI`, `anthropic`, `GiesChat Course Agent`); defaults to Azure OpenAI. */
  providers?: [string, string];
  questions: string[];
  /** Two prompts to compare, one per side; replaces `instructions`, and the models may match. */
  prompts?: [string, string];
};

export type AdminModelTestAnswer = {
  model: string;
  provider?: string;
  text: string;
  /** Wall time of the model call, in milliseconds. */
  ms: number;
  error?: string;
};

export type AdminModelTestResult = {
  question: string;
  answers: AdminModelTestAnswer[];
};

export type AdminModelTestResponse = { results: AdminModelTestResult[] };

export type AdminPromptBuilderQuestion = {
  question: string;
  options: string[];
};

export type AdminPromptBuilderAnswer = {
  question: string;
  answer: string;
};

/** The prompt builder's input; it reads the agent's documents and saves nothing. */
export type AdminPromptBuilderRequest = {
  /** Omitted for an agent not created yet: no documents. */
  agent_id?: string;
  /** What the professor wants the agent to do, in their own words. */
  request: string;
  /** The prompt to improve; omitted when starting a new one. */
  current?: string;
  name?: string;
  description?: string;
  answers?: AdminPromptBuilderAnswer[];
  /** A draft to revise, sent with `changes` by Write again. */
  draft?: string;
  changes?: string;
};

export type AdminPromptBuilderQuestionsResponse = {
  questions: AdminPromptBuilderQuestion[];
  documents: number;
};

export type AdminPromptBuilderWriteResponse = {
  instructions: string;
  documents: number;
};

/** Drafts suggested questions from the agent's instructions and documents; saves nothing. */
export type AdminSuggestQuestionsRequest = {
  /** Omitted for an agent not created yet: instructions only, no documents. */
  agent_id?: string;
  /** The form's current instructions, so unsaved edits count. */
  instructions: string;
  name?: string;
  description?: string;
  /** `test` drafts five hard questions for Test models instead of short starter questions. */
  purpose?: 'test';
};

export type AdminSuggestQuestionsResponse = {
  questions: string[];
  /** How many of the agent's documents the model read. */
  documents: number;
};

/** Why the website crawler left a link out; the Test panel lists it. */
export type WebsiteSkipReason =
  | 'robots'
  | 'offsite'
  | 'outside'
  | 'empty'
  | 'not_html'
  | 'too_large'
  | 'limit'
  | 'error';

export type WebsiteSkipped = { url: string; reason: WebsiteSkipReason };

/** One crawled page. `text` is Luna's Markdown when `cleaned`, otherwise the plain page text. */
export type WebsitePage = {
  url: string;
  title: string;
  text: string;
  words: number;
  cleaned: boolean;
};

export type AdminWebsitePreviewResponse = {
  url: string;
  pages: WebsitePage[];
  skipped: WebsiteSkipped[];
};

/** A saved website copy on an agent, as the Websites list shows it. */
export type AdminWebsiteItem = { file_id: string; url: string; pages: number; checkedAt: string };

export type AdminWebsiteSaveResponse = { website: AdminWebsiteItem };

/** The caller's own analytics panel layout. Array order is the panel order. */
export type AdminDashboardLayoutResponse = {
  panels: AdminDashboardPanel[];
};

/** The caller's weekly agent email: which dashboard agents, to which Illinois addresses, and when. */
export type AdminWeeklyDigest = {
  agentIds: string[];
  emails: string[];
  /** 0 = Sunday … 6 = Saturday, in `timezone`. Defaults to Friday. */
  sendDay: number;
  /** 0–23, in `timezone`. Defaults to 17 (5 PM). */
  sendHour: number;
  /** IANA zone. Defaults to America/Chicago. */
  timezone: string;
};

/** Where the test email went: always the caller's own address. */
export type AdminWeeklyDigestTestResponse = { email: string };

/** Someone holding `test:features`: sees test models and features gated for testers. */
export type AdminTester = { id: string; name: string; email: string };

export type AdminTestersResponse = { testers: AdminTester[] };

/** A Gies agent the tester can open, for the Testing tab's links. */
export type AdminReviewAgent = { id: string; name: string };

/** A Gies reply the tester has not picked on yet: their own, or another tester's on a sample course. */
export type AdminReviewQueueItem = {
  messageId: string;
  conversationId: string;
  agentId: string;
  agentName: string;
  askedAt: string;
  /** Another tester's reply on a sample-course agent; its conversation isn't the caller's to open. */
  shared?: boolean;
};

export type AdminReviewQueue = {
  items: AdminReviewQueueItem[];
  total: number;
  reviewed: number;
  agents: AdminReviewAgent[];
};

/** A blind card: which answer is Gies stays on the server until the pick is saved. */
export type AdminReviewCard = AdminReviewQueueItem & {
  question: string;
  answers: { A: string; B: string };
  /** The agent's documents now, for checking an answer against them. */
  documents?: {
    fileId: string;
    name: string;
    /** Uploaded before originals were kept (2026-12-09): it opens as its extracted text. */
    textOnly?: boolean;
  }[];
};

export type AdminReviewInput = { pick: ReviewPick; reasons: ReviewReason[]; why?: string };

export type AdminReviewSaved = { giesSide: 'A' | 'B'; rivalModel: string };

export interface MCPServerStatus {
  requiresOAuth: boolean;
  connectionState: 'disconnected' | 'connecting' | 'connected' | 'error';
}

export interface MCPConnectionStatusResponse {
  success: boolean;
  connectionStatus: Record<string, MCPServerStatus>;
  /** Server-configured OAuth completion window in ms (`MCP_OAUTH_HANDLING_TIMEOUT`) */
  oauthTimeout?: number;
}

export interface MCPServerConnectionStatusResponse {
  success: boolean;
  serverName: string;
  requiresOAuth: boolean;
  connectionStatus: 'disconnected' | 'connecting' | 'connected' | 'error';
}

export interface MCPAuthValuesResponse {
  success: boolean;
  serverName: string;
  authValueFlags: Record<string, boolean>;
}

/**
 * User Favorites — pinned agents, models, and model specs.
 * Exactly one variant should be set per entry; exclusivity is enforced
 * server-side in FavoritesController. Shape is loose for state-update ergonomics.
 */
export type TUserFavorite = {
  agentId?: string;
  model?: string;
  endpoint?: string;
  spec?: string;
};

/**
 * Tool favorites — starred marketplace items (built-in capabilities, plugin
 * tools, MCP servers, skills). Identity is the compound (itemType, itemId)
 * pair, matching the marketplace `itemKey` format `itemType:itemId`.
 */
export type TToolFavoriteType = 'builtin' | 'tool' | 'mcp' | 'skill';

export type TToolFavorite = {
  itemType: TToolFavoriteType;
  itemId: string;
};

/* SharePoint Graph API Token */
export type GraphTokenParams = {
  scopes: string;
};

export type GraphTokenResponse = {
  access_token: string;
  token_type: string;
  expires_in: number;
  scope: string;
};
