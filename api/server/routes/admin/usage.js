const express = require('express');
const { nanoid } = require('nanoid');
const {
  crawlSite,
  cleanPages,
  callTestModel,
  topicsModelFromConfig,
  searchAgentDocuments,
  createTesterHandlers,
  createReviewHandlers,
  createAdminUsageHandlers,
  createTranscriptHandlers,
  createAdminApiKeyHandlers,
  modelTestEndpointFromConfig,
  modelTestEndpointsFromConfig,
  createWeeklyDigestTestHandler,
  denyReplayBot,
} = require('@librechat/api');
const { SystemCapabilities } = require('@librechat/data-schemas');
const { requireCapability, hasCapability } = require('~/server/middleware/roles/capabilities');
const { findAccessibleResources } = require('~/server/services/PermissionService');
const { copyAgentDocuments } = require('~/server/services/Files/copy');
const { sendCollaboratorInvite, sendRoleChange } = require('~/server/services/AgentInvites');
const { grantAgentAccess, revokeAgentAccess } = require('~/server/services/AgentAccess');
const { siteStore, replaceWebsiteCopy } = require('~/server/services/Websites');
const { sendWeeklyDigest } = require('~/server/services/WeeklyDigest');
const { requireJwtAuth } = require('~/server/middleware');
const { getAppConfig } = require('~/server/services/Config');
const db = require('~/models');

const router = express.Router();

const requireReadGroups = requireCapability(SystemCapabilities.READ_GROUPS);
/**
 * A class filter reads that class's roster (and a 404 for an unknown id makes group ids
 * enumerable), so it stays with `read:groups` holders. Without one, every route is scoped
 * to the caller's own agents.
 */
const requireClassAccess = (req, res, next) =>
  req.query.groupId === undefined ? next() : requireReadGroups(req, res, next);

/**
 * `manage:agents` already bypasses agent ACLs on `/api/agents`; here it gives author powers on
 * every dashboard agent and the Admin tab that lists them. A failed check counts as no.
 */
const isAgentAdmin = (user) =>
  hasCapability(user, SystemCapabilities.MANAGE_AGENTS).catch(() => false);

/** Holds `test:features`: sees test models. A failed check counts as no. */
const isTester = (user) => hasCapability(user, SystemCapabilities.TEST_FEATURES).catch(() => false);

const handlers = createAdminUsageHandlers({
  findAgents: db.getAgents,
  /**
   * The service wrapper, not `db.findAccessibleResources`: the db method takes a
   * positional principals list, while the handler passes `{ userId, role, ... }`.
   * The service resolves the caller's full principal set (user + groups + role +
   * public) first, so agents shared with a professor via a group stay in scope.
   */
  findAccessibleResources,
  findGroupById: db.findGroupById,
  findUsers: db.findUsers,
  aggregateAgentUsage: db.aggregateAgentUsage,
  aggregateStudentUsage: db.aggregateStudentUsage,
  aggregateAgentAnalytics: db.aggregateAgentAnalytics,
  sampleStudentMessages: db.sampleStudentMessages,
  resolveTopicsModel: async () => topicsModelFromConfig(await getAppConfig()),
  resolveModelTestEndpoints: async () => modelTestEndpointsFromConfig(await getAppConfig()),
  searchDocuments: searchAgentDocuments,
  askTestModel: callTestModel,
  updateUser: db.updateUser,
  saveWeeklyDigestSettings: db.saveWeeklyDigestSettings,
  setAgentEmbed: db.setAgentEmbed,
  getAgent: db.getAgent,
  setAgentMeta: db.setAgentMeta,
  createAgent: db.createAgent,
  updateAgent: db.updateAgent,
  getFiles: db.getFiles,
  copyDocuments: copyAgentDocuments,
  sendCollaboratorInvite,
  createAgentId: () => `agent_${nanoid()}`,
  sendRoleChange,
  releaseAppKeyAgent: db.releaseAppKeyAgent,
  grantAgentAccess,
  revokeAgentAccess,
  crawlWebsite: (url) => crawlSite(url),
  cleanWebsitePages: async (pages) => cleanPages(pages, await siteStore.resolveEndpoint()),
  replaceWebsiteCopy,
  isAgentAdmin,
  isTester,
});

const testerHandlers = createTesterHandlers({
  isAgentAdmin,
  listUserIdsWithCapability: db.listUserIdsWithCapability,
  findUser: db.findUser,
  findUsers: db.findUsers,
  grantCapability: db.grantCapability,
  revokeCapability: db.revokeCapability,
  recordAuditEntry: db.recordAuditEntry,
});

const apiKeyHandlers = createAdminApiKeyHandlers({
  findAgents: db.getAgents,
  createAgentApiKey: db.createAgentApiKey,
  listAgentApiKeysForAgents: db.listAgentApiKeysForAgents,
  deleteAgentApiKeyForAgents: db.deleteAgentApiKeyForAgents,
  isAgentAdmin,
});

/**
 * Sample-course agents every tester reviews (comma-separated ids). ponytail: defaults to the
 * production FIN 199 sample; set REVIEW_SHARED_AGENTS to change the set without a code change.
 */
const REVIEW_SHARED_AGENTS = (process.env.REVIEW_SHARED_AGENTS ?? 'agent_V_-OezbDXsHXMoi_pMX-R')
  .split(',')
  .map((id) => id.trim())
  .filter(Boolean);

const reviewHandlers = createReviewHandlers({
  canReview: isTester,
  listTesterIds: () => db.listUserIdsWithCapability(SystemCapabilities.TEST_FEATURES),
  sharedAgentIds: REVIEW_SHARED_AGENTS,
  grantAgentAccess,
  findAgents: db.getAgents,
  findAccessibleResources,
  getAgent: db.getAgent,
  getFiles: db.getFiles,
  getConvo: db.getConvo,
  getMessages: db.getMessages,
  findAgentReplies: db.findAgentReplies,
  findReplyReviews: db.findReplyReviews,
  getReplyReview: db.getReplyReview,
  findFirstReplyReview: db.findFirstReplyReview,
  createReplyReview: db.createReplyReview,
  setReplyVerdict: db.setReplyVerdict,
  clearReplyVerdict: db.clearReplyVerdict,
  resolveModelTestEndpoint: async () => modelTestEndpointFromConfig(await getAppConfig()),
  searchDocuments: searchAgentDocuments,
  askTestModel: callTestModel,
});

const transcriptHandlers = createTranscriptHandlers({
  findAgents: db.getAgents,
  findAccessibleResources,
  findUsers: db.findUsers,
  isAgentAdmin,
  setAgentTranscripts: db.setAgentTranscripts,
  listAgentConversations: db.listAgentConversations,
  getAgentConversation: db.getAgentConversation,
});

/**
 * Open to every signed-in user (2026-10-28). The handlers' usage scope (author, EDIT,
 * collaborator or co-admin, dashboard-built only) is the boundary, so each person sees
 * and changes only their own agents, and the people who used them.
 */
router.use(requireJwtAuth);

router.get('/agents', requireClassAccess, handlers.listAgentUsage);
/** Transcripts: the dashboard's own scope reads them; only the author or a co-admin flips the switch. */
router.put('/agents/:agent_id/transcripts', transcriptHandlers.updateTranscripts);
router.get('/agents/:agent_id/conversations', transcriptHandlers.listConversations);
router.get('/agents/:agent_id/conversations/:conversationId', transcriptHandlers.getTranscript);
router.get('/analytics', requireClassAccess, handlers.listAgentAnalytics);
/** Reads student message text server-side; returns topic labels and counts only. */
router.get('/topics', requireClassAccess, handlers.listAgentTopics);
router.get('/agents/:agent_id/students', requireClassAccess, handlers.listAgentStudentUsage);

/**
 * Embedding is a share decision about an agent the caller already edits, so the
 * usage scope (author-or-EDIT) is the whole gate — no roster is read.
 */
router.put('/agents/:agent_id/embed', handlers.updateAgentEmbed);
router.delete('/agents/:agent_id/embed', handlers.revokeAgentEmbed);

/** Admin only: a viewer grant so someone else's agent appears in the admin's chat. */
router.post('/agents/:agent_id/chat-access', handlers.openAgentChat);

/**
 * Agent API keys: an author/co-admin decision about an agent; no roster is read.
 */
router.get('/api-keys', apiKeyHandlers.listApiKeys);
router.post('/agents/:agent_id/api-keys', apiKeyHandlers.createApiKey);
router.delete('/api-keys/:key_id', apiKeyHandlers.revokeApiKey);

/**
 * Websites. Test reads a public site and stores nothing; Add/Refresh writes a document onto
 * an agent the caller already edits (usage scope). No roster is read.
 */
router.post('/websites/preview', handlers.previewWebsite);
router.post('/agents/:agent_id/websites', handlers.saveAgentWebsite);

/**
 * Draft collaboration. All of these resolve the agent through the usage scope; the
 * handlers themselves narrow "author only" or "draft owner only" where the design says so.
 */
router.put('/agents/:agent_id/collaborators', denyReplayBot, handlers.updateAgentCollaborators);
router.post('/agents/:agent_id/transfer', denyReplayBot, handlers.transferAgent);
router.get('/agents/:agent_id/drafts', handlers.listAgentDrafts);
router.post('/agents/:agent_id/drafts', handlers.openAgentDraft);
router.post('/agents/:agent_id/drafts/:draft_id/post', handlers.postAgentDraft);
/** The draft's owner brings it up to date with production: preview, then apply with their picks. */
router.get('/agents/:agent_id/drafts/:draft_id/update', handlers.previewDraftUpdate);
router.post('/agents/:agent_id/drafts/:draft_id/update', handlers.updateAgentDraft);

/**
 * Compares two models on an agent the caller can edit (usage scope) or on a new agent's
 * instructions. Reads no class data and writes nothing.
 */
router.post('/model-test', handlers.testAgentModels);
router.post('/suggested-questions', handlers.suggestQuestions);
router.post('/prompt-builder/questions', handlers.builderQuestions);
router.post('/prompt-builder/write', handlers.builderWrite);

/** Who sees test models and tester-only features. Admins (`manage:agents`) only. */
router.get('/testers', testerHandlers.listTesters);
router.post('/testers', testerHandlers.addTester);
router.delete('/testers/:userId', testerHandlers.removeTester);

/** Blind A/B picks on the caller's own Gies replies, for the course model's training data. Testers only. */
router.get('/testing/queue', reviewHandlers.getQueue);
router.post('/testing/replies/:messageId/rival', reviewHandlers.getCard);
router.put('/testing/replies/:messageId/review', reviewHandlers.saveReview);
router.delete('/testing/replies/:messageId/review', reviewHandlers.undoReview);

router.get('/layout', handlers.getDashboardLayout);
router.put('/layout', handlers.updateDashboardLayout);

/** The caller's own weekly email; agents are re-checked against the usage scope on save and at send time. */
router.get('/digest', handlers.getWeeklyDigest);
router.put('/digest', handlers.updateWeeklyDigest);
/** A sample of the weekly email, to the caller's own address only; one a minute. */
router.post(
  '/digest/test',
  createWeeklyDigestTestHandler({
    findAgents: db.getAgents,
    findAccessibleResources,
    sendWeeklyDigest,
  }),
);

/**
 * The dashboard's handlers, which dashboard management keys run as the key's owner
 * (routes/agents/appKeys.js), so a key reads exactly what the dashboard shows.
 */
router.keyHandlers = {
  analytics: handlers.listAgentAnalytics,
  topics: handlers.listAgentTopics,
  listConversations: transcriptHandlers.listConversations,
  getTranscript: transcriptHandlers.getTranscript,
  saveWebsite: handlers.saveAgentWebsite,
};
router.isAgentAdmin = isAgentAdmin;

module.exports = router;
