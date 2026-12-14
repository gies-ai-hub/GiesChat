/**
 * The API keys panel: a signed-in user's app keys, their agents and usage. Admins with
 * `manage:agents` also see everyone's keys and may regenerate, revoke or re-cap them.
 */
const express = require('express');
const { Permissions, PermissionTypes } = require('librechat-data-provider');
const { SystemCapabilities } = require('@librechat/data-schemas');
const {
  generateCheckAccess,
  createAppKeyHandlers,
  getTransactionsConfig,
} = require('@librechat/api');
const { hasCapability } = require('~/server/middleware/roles/capabilities');
const { requireJwtAuth, checkBan } = require('~/server/middleware');
const { defaultDailyTokenCap } = require('~/server/routes/agents/middleware');
const { getAppConfig } = require('~/server/services/Config');
const db = require('~/models');

/** Making a key is part of building agents, so it takes the same permission. */
const checkAgentCreate = generateCheckAccess({
  permissionType: PermissionTypes.AGENTS,
  permissions: [Permissions.USE, Permissions.CREATE],
  getRoleByName: db.getRoleByName,
});

const handlers = createAppKeyHandlers({
  listAppKeys: db.listAppKeys,
  getAppKey: db.getAppKey,
  createAgentApiKey: db.createAgentApiKey,
  updateAppKey: db.updateAppKey,
  regenerateAppKey: db.regenerateAppKey,
  deleteAppKey: db.deleteAppKey,
  setAppKeyCap: db.setAppKeyCap,
  getAgents: db.getAgents,
  findUsers: db.findUsers,
  aggregateAppKeyUsage: db.aggregateAppKeyUsage,
  isAgentAdmin: (user) => hasCapability(user, SystemCapabilities.MANAGE_AGENTS).catch(() => false),
  usageAvailable: async () => getTransactionsConfig(await getAppConfig())?.enabled !== false,
  defaultDailyTokenCap,
});

const router = express.Router();
router.use(requireJwtAuth);
router.use(checkBan);

router.get('/', handlers.listAppKeys);
router.post('/', checkAgentCreate, handlers.createAppKey);
router.patch('/:key_id', handlers.updateAppKey);
router.post('/:key_id/regenerate', handlers.regenerateAppKey);
router.delete('/:key_id', handlers.revokeAppKey);
router.put('/:key_id/cap', handlers.setAppKeyCap);

module.exports = router;
