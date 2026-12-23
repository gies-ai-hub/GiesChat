const express = require('express');
const mongoose = require('mongoose');
const { logger, SystemCapabilities } = require('@librechat/data-schemas');
const { PermissionBits, PrincipalType, ResourceType } = require('librechat-data-provider');
const { hasCapability } = require('~/server/middleware/roles/capabilities');
const { checkPermission } = require('~/server/services/PermissionService');
const { grantAgentAccess, revokeAgentAccess } = require('~/server/services/AgentAccess');
const { requireJwtAuth } = require('~/server/middleware');
const db = require('~/models');

/**
 * "Anyone with the link can chat": while an agent's link is on, a signed-in user who opens it
 * gets an ordinary Viewer grant, so every existing access check and list works unchanged.
 * `joinedUserIds` records who came in through the link, so turning it off removes only them.
 *
 * ponytail: the model lives here, not in data-schemas, because nothing else reads it.
 * Move it there if another package needs it.
 */
const AgentLinkShare =
  mongoose.models.AgentLinkShare ||
  mongoose.model(
    'AgentLinkShare',
    new mongoose.Schema(
      {
        agentId: { type: String, required: true, unique: true },
        agentDbId: { type: mongoose.Schema.Types.ObjectId, required: true },
        enabled: { type: Boolean, default: false },
        joinedUserIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
        updatedBy: { type: mongoose.Schema.Types.ObjectId },
      },
      { timestamps: true },
    ),
  );

const holds = (user, agent, requiredPermission) =>
  checkPermission({
    userId: user.id,
    role: user.role,
    resourceType: ResourceType.AGENT,
    resourceId: agent._id,
    requiredPermission,
  });

/** The agent's owner (who holds SHARE) or an agents admin may turn the link on or off. */
const canManage = async (user, agent) =>
  (await holds(user, agent, PermissionBits.SHARE)) ||
  hasCapability(user, SystemCapabilities.MANAGE_AGENTS).catch(() => false);

const status = (share) => ({
  enabled: share?.enabled === true,
  joinedCount: share?.joinedUserIds?.length ?? 0,
});

/**
 * Removes the Viewer grants that link joiners gave themselves. A joiner the owner has since
 * added by name (granted by the owner) or promoted keeps their access.
 */
async function revokeLinkJoiners(share) {
  const joined = new Set(share.joinedUserIds.map(String));
  const entries = await db.findEntriesByResource(ResourceType.AGENT, share.agentDbId);
  const selfGranted = entries.filter(
    (entry) =>
      entry.principalType === PrincipalType.USER &&
      joined.has(String(entry.principalId)) &&
      entry.permBits === PermissionBits.VIEW &&
      String(entry.grantedBy) === String(entry.principalId),
  );
  await Promise.all(
    selfGranted.map((entry) =>
      revokeAgentAccess({ userId: String(entry.principalId), agentDbId: share.agentDbId }),
    ),
  );
}

const router = express.Router();
router.use(requireJwtAuth);

/** Loads the agent named in the path, or answers 404. */
router.param('agent_id', async (req, res, next, agentId) => {
  try {
    req.agent = await db.getAgent({ id: agentId });
    if (req.agent == null) {
      return res.status(404).json({ error: 'Agent not found' });
    }
    next();
  } catch (error) {
    next(error);
  }
});

router.get('/:agent_id', async (req, res) => {
  try {
    if (!(await canManage(req.user, req.agent))) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    res.json(status(await AgentLinkShare.findOne({ agentId: req.agent.id }).lean()));
  } catch (error) {
    logger.error('[agentLinks] get error:', error);
    res.status(500).json({ error: 'Failed to load link access' });
  }
});

router.put('/:agent_id', async (req, res) => {
  const { enabled } = req.body ?? {};
  if (typeof enabled !== 'boolean') {
    return res.status(400).json({ error: '`enabled` must be true or false' });
  }
  try {
    const { agent, user } = req;
    if (!(await canManage(user, agent))) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (enabled) {
      const share = await AgentLinkShare.findOneAndUpdate(
        { agentId: agent.id },
        { enabled: true, agentDbId: agent._id, updatedBy: user.id },
        { upsert: true, new: true, lean: true },
      );
      return res.json(status(share));
    }
    /** Close the link and clear the list in one step first, so no join slips in between. */
    const before = await AgentLinkShare.findOneAndUpdate(
      { agentId: agent.id },
      { enabled: false, joinedUserIds: [], agentDbId: agent._id, updatedBy: user.id },
      { upsert: true, new: false, lean: true },
    );
    if (before != null) {
      await revokeLinkJoiners(before);
    }
    res.json(status(null));
  } catch (error) {
    logger.error('[agentLinks] update error:', error);
    res.status(500).json({ error: 'Failed to update link access' });
  }
});

/**
 * Any signed-in user: joins the agent through its link while the link is on. Someone who can
 * already see the agent is left as they are, since a grant would replace a higher role.
 */
router.post('/:agent_id/join', async (req, res) => {
  try {
    const { agent, user } = req;
    if (await holds(user, agent, PermissionBits.VIEW)) {
      return res.json({ granted: false });
    }
    const share = await AgentLinkShare.findOneAndUpdate(
      { agentId: agent.id, enabled: true },
      { $addToSet: { joinedUserIds: user.id } },
    );
    if (share == null) {
      return res.status(403).json({ error: 'Link access is off for this agent' });
    }
    await grantAgentAccess({ userId: user.id, agentDbId: agent._id, role: 'viewer' });
    /** A turn-off that ran meanwhile may have missed this grant, so check again and undo it. */
    const stillOpen = await AgentLinkShare.exists({
      agentId: agent.id,
      enabled: true,
      joinedUserIds: user.id,
    });
    if (!stillOpen) {
      await revokeAgentAccess({ userId: user.id, agentDbId: agent._id });
      return res.status(403).json({ error: 'Link access is off for this agent' });
    }
    res.json({ granted: true });
  } catch (error) {
    logger.error('[agentLinks] join error:', error);
    res.status(500).json({ error: 'Failed to join the agent' });
  }
});

module.exports = router;
module.exports.AgentLinkShare = AgentLinkShare;
