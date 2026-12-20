const { logger } = require('@librechat/data-schemas');
const { CacheKeys } = require('librechat-data-provider');
const { generateAgentIcon, getAppConfigOptionsFromUser } = require('@librechat/api');
const { getStrategyFunctions } = require('~/server/services/Files/strategies');
const { resizeAvatar } = require('~/server/services/Files/images/avatar');
const { getFileStrategy } = require('~/server/utils/getFileStrategy');
const { getAppConfig } = require('~/server/services/Config');
const { getLogStores } = require('~/cache');
const db = require('~/models');

/**
 * The builder uploads a chosen avatar right after Create; waiting first means that upload
 * usually lands before we pay for an icon nobody will keep.
 */
const AUTO_ICON_DELAY_MS = 10_000;

/** Resizes an image and stores it through the avatar file strategy, like an upload. */
async function storeAgentAvatar({ user, appConfig, agentId, buffer }) {
  const source = getFileStrategy(appConfig, { isAvatar: true });
  const resized = await resizeAvatar({ userId: user.id, input: buffer });
  const { processAvatar } = getStrategyFunctions(source);
  const filepath = await processAvatar({
    buffer: resized,
    userId: user.id,
    manual: 'false',
    agentId,
    tenantId: user.tenantId,
  });
  return { filepath, source };
}

async function clearAvatarCache(userId) {
  try {
    await getLogStores(CacheKeys.S3_EXPIRY_INTERVAL).delete(`${userId}:agents_avatar_refresh`);
  } catch (error) {
    logger.error('[agentIcon] Error invalidating avatar refresh cache', error);
  }
}

async function drawMissingIcon(user, agentId) {
  const agent = await db.getAgent({ id: agentId });
  if (!agent || agent.avatar?.filepath) {
    return;
  }
  const image = await generateAgentIcon({ name: agent.name, description: agent.description });
  const appConfig = await getAppConfig(getAppConfigOptionsFromUser(user));
  const avatar = await storeAgentAvatar({ user, appConfig, agentId, buffer: image });
  const saved = await db.updateAgent(
    { id: agentId, 'avatar.filepath': { $in: [null, ''] } },
    { avatar },
    { skipVersioning: true },
  );
  if (saved) {
    await clearAvatarCache(user.id);
    logger.info(`[agentIcon] Drew an icon for ${agentId}`);
    return;
  }
  const { deleteFile } = getStrategyFunctions(avatar.source);
  await deleteFile(
    { user, config: appConfig },
    { filepath: avatar.filepath, user: user.id, tenantId: user.tenantId },
  );
}

/**
 * Gives a dashboard agent created with no avatar an icon in the background. Saved only while
 * the agent still has none, without a new version; failures are logged and nobody is told.
 */
function scheduleMissingIcon(user, agent) {
  if (agent?.createdVia !== 'dashboard' || agent.avatar?.filepath) {
    return;
  }
  const timer = setTimeout(() => {
    drawMissingIcon(user, agent.id).catch((error) =>
      logger.warn(`[agentIcon] No icon for ${agent.id}: ${error.message}`),
    );
  }, AUTO_ICON_DELAY_MS);
  timer.unref?.();
}

module.exports = { storeAgentAvatar, scheduleMissingIcon, drawMissingIcon };
