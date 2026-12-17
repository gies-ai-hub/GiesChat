import { logger, isValidObjectIdString } from '@librechat/data-schemas';
import type { AdminAgentApiKey } from 'librechat-data-provider';
import type {
  IAgent,
  IUser,
  AgentApiKeyListItem,
  AgentApiKeyCreateData,
  AgentApiKeyCreateResult,
} from '@librechat/data-schemas';
import type { FilterQuery } from 'mongoose';
import type { Response } from 'express';
import type { ServerRequest } from '~/types/http';

export interface AdminApiKeyDeps {
  findAgents: (
    filter: FilterQuery<IAgent>,
    fieldsToSelect?: string | string[] | null,
  ) => Promise<IAgent[]>;
  createAgentApiKey: (data: AgentApiKeyCreateData) => Promise<AgentApiKeyCreateResult>;
  listAgentApiKeysForAgents: (agentIds: string[]) => Promise<AgentApiKeyListItem[]>;
  deleteAgentApiKeyForAgents: (keyId: string, agentIds: string[]) => Promise<boolean>;
  /** Holds `manage:agents`: manages keys on every dashboard agent, as in `AdminUsageDeps`. */
  isAgentAdmin: (user: IUser) => Promise<boolean>;
}

type Handler = (req: ServerRequest, res: Response) => Promise<Response>;

export interface AdminApiKeyHandlers {
  listApiKeys: Handler;
  createApiKey: Handler;
  revokeApiKey: Handler;
}

const DASHBOARD_ORIGIN = 'dashboard';
const NAME_MAX = 100;
/** An Entra application (client) id. */
export const APP_ID_PATTERN: RegExp =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Dashboard agents the caller may hold keys on: as an owner or co-admin, or any of them with
 * `manage:agents` when asking about one agent (`agentId`) or for the Admin view (`all`).
 * Collaborators and EDIT shares never do. A management key re-checks its maker against this
 * on every call, because its routes run the builder's handlers without the ACL middleware.
 */
export async function findKeyAgentIds(
  deps: Pick<AdminApiKeyDeps, 'findAgents' | 'isAgentAdmin'>,
  caller: IUser,
  agentId?: string,
  all = false,
): Promise<string[]> {
  const callerId = String(caller._id);
  const admin = (agentId !== undefined || all) && (await deps.isAgentAdmin(caller));
  const agents = await deps.findAgents(
    {
      createdVia: DASHBOARD_ORIGIN,
      draftOf: { $exists: false },
      ...(agentId === undefined ? {} : { id: agentId }),
      ...(admin
        ? {}
        : { $or: [{ author: callerId }, { coOwners: callerId }, { coAdmins: callerId }] }),
    },
    'id',
  );
  return agents.map((agent) => agent.id);
}

/** A management key's per-call check: its maker as author or co-admin, as an admin, or neither. */
export async function keyAgentAccess(
  deps: Pick<AdminApiKeyDeps, 'findAgents' | 'isAgentAdmin'>,
  caller: IUser,
  agentId: string,
): Promise<'member' | 'admin' | null> {
  const notAdmin = async () => false;
  const [own] = await findKeyAgentIds({ ...deps, isAgentAdmin: notAdmin }, caller, agentId);
  if (own !== undefined) {
    return 'member';
  }
  const [any] = await findKeyAgentIds(deps, caller, agentId);
  return any === undefined ? null : 'admin';
}

const iso = (date?: Date | null): string | null => (date ? new Date(date).toISOString() : null);

export function toApiKeyItem(key: AgentApiKeyListItem): AdminAgentApiKey {
  return {
    id: key.id,
    agentId: key.agentId ?? '',
    name: key.name,
    keyPrefix: key.keyPrefix,
    kind: key.kind === 'manage' ? 'manage' : 'site',
    audience: key.audience ?? '',
    lastUsedAt: iso(key.lastUsedAt),
    requestCount: key.requestCount ?? 0,
    createdAt: iso(key.createdAt) ?? '',
  };
}

export function createAdminApiKeyHandlers(deps: AdminApiKeyDeps): AdminApiKeyHandlers {
  const managedAgentIds = (caller: IUser, agentId?: string, all = false) =>
    findKeyAgentIds(deps, caller, agentId, all);

  async function listApiKeys(req: ServerRequest, res: Response): Promise<Response> {
    if (req.user == null) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    try {
      const all = req.query.view === 'admin';
      if (all && !(await deps.isAgentAdmin(req.user))) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      const keys = await deps.listAgentApiKeysForAgents(
        await managedAgentIds(req.user, undefined, all),
      );
      return res.status(200).json({ keys: keys.map(toApiKeyItem) });
    } catch (error) {
      logger.error('[adminApiKeys] list error:', error);
      return res.status(500).json({ error: 'Failed to load API keys' });
    }
  }

  async function createApiKey(req: ServerRequest, res: Response): Promise<Response> {
    const agentId = (req.params as { agent_id?: unknown }).agent_id;
    if (typeof agentId !== 'string') {
      return res.status(400).json({ error: 'agent_id is required' });
    }
    if (req.user == null) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const body = (req.body ?? {}) as { name?: unknown };
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (name === '' || name.length > NAME_MAX) {
      return res
        .status(400)
        .json({ error: `Name must be 1 to ${NAME_MAX} characters`, field: 'name' });
    }
    try {
      const [managed] = await managedAgentIds(req.user, agentId);
      if (managed === undefined) {
        return res.status(404).json({ error: 'Agent not found' });
      }
      const created = await deps.createAgentApiKey({
        userId: String(req.user._id),
        name,
        agentId,
        kind: 'manage',
      });
      return res
        .status(201)
        .json({ key: created.key, apiKey: toApiKeyItem({ ...created, requestCount: 0 }) });
    } catch (error) {
      logger.error('[adminApiKeys] create error:', error);
      return res.status(500).json({ error: 'Failed to create API key' });
    }
  }

  async function revokeApiKey(req: ServerRequest, res: Response): Promise<Response> {
    const keyId = (req.params as { key_id?: unknown }).key_id;
    if (req.user == null) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    if (typeof keyId !== 'string' || !isValidObjectIdString(keyId)) {
      return res.status(404).json({ error: 'API key not found' });
    }
    try {
      const deleted = await deps.deleteAgentApiKeyForAgents(
        keyId,
        await managedAgentIds(req.user, undefined, true),
      );
      return deleted
        ? res.status(200).json({ deleted: true })
        : res.status(404).json({ error: 'API key not found' });
    } catch (error) {
      logger.error('[adminApiKeys] revoke error:', error);
      return res.status(500).json({ error: 'Failed to revoke API key' });
    }
  }

  return { listApiKeys, createApiKey, revokeApiKey };
}
