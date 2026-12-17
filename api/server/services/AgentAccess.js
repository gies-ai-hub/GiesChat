const { PrincipalType, ResourceType, AccessRoleIds } = require('librechat-data-provider');
const db = require('~/models');

/** ACL roles per grant: `owner` mirrors `createAgentHandler` (agent + remote agent). */
const GRANTS = {
  owner: [
    [ResourceType.AGENT, AccessRoleIds.AGENT_OWNER],
    [ResourceType.REMOTE_AGENT, AccessRoleIds.REMOTE_AGENT_OWNER],
  ],
  editor: [[ResourceType.AGENT, AccessRoleIds.AGENT_EDITOR]],
  viewer: [[ResourceType.AGENT, AccessRoleIds.AGENT_VIEWER]],
};

/**
 * Grants a user one role on a class agent: `owner` of their own draft, `editor` of
 * production as a co-admin, `viewer` of a draft so the author and co-admins can open it.
 *
 * @param {{ userId: string, agentDbId: string, role: 'owner'|'editor'|'viewer', grantedBy?: string }} params
 * @returns {Promise<void>}
 */
const grantAgentAccess = async ({ userId, agentDbId, role, grantedBy }) => {
  /**
   * Required here, not at the top: PermissionService → GraphApiService → openidStrategy →
   * this module is a require cycle, and a top-level destructure captured `undefined`, so every
   * grant threw "grantPermission is not a function".
   */
  const { grantPermission } = require('~/server/services/PermissionService');
  await Promise.all(
    GRANTS[role].map(([resourceType, accessRoleId]) =>
      grantPermission({
        principalType: PrincipalType.USER,
        principalId: userId,
        resourceType,
        resourceId: agentDbId,
        accessRoleId,
        grantedBy: grantedBy ?? userId,
      }),
    ),
  );
};

/**
 * Removes the user's grants on one agent, whatever their role, the remote-agent row an
 * owner also holds included.
 *
 * @param {{ userId: string, agentDbId: string }} params
 * @returns {Promise<void>}
 */
const revokeAgentAccess = async ({ userId, agentDbId }) => {
  await Promise.all(
    [ResourceType.AGENT, ResourceType.REMOTE_AGENT].map((resourceType) =>
      db.revokePermission(PrincipalType.USER, userId, resourceType, agentDbId),
    ),
  );
};

module.exports = { grantAgentAccess, revokeAgentAccess };
