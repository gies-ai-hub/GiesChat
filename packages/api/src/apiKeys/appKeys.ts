import { logger, isValidObjectIdString } from '@librechat/data-schemas';
import type { AppKey, AppKeyAgent } from 'librechat-data-provider';
import type {
  IUser,
  AppKeyRecord,
  AppKeyUsageRow,
  AppKeyAgentUsageRow,
  AgentApiKeyCreateData,
  AgentApiKeyCreateResult,
} from '@librechat/data-schemas';
import type { FilterQuery } from 'mongoose';
import type { Response } from 'express';
import type { ServerRequest } from '~/types/http';
import { APP_ID_PATTERN } from '~/admin/apiKeys';
import { appKeyCap, appKeyTokensToday } from './agentKeyAuth';

type AgentRow = {
  id: string;
  name?: string | null;
  model?: string;
  tool_resources?: { context?: { file_ids?: string[] } };
};

export interface AppKeyHandlerDeps {
  listAppKeys: (filter: { userId?: string }) => Promise<AppKeyRecord[]>;
  getAppKey: (keyId: string) => Promise<AppKeyRecord | null>;
  createAgentApiKey: (data: AgentApiKeyCreateData) => Promise<AgentApiKeyCreateResult>;
  updateAppKey: (
    keyId: string,
    userId: string,
    update: { name: string; audience: string | null },
  ) => Promise<boolean>;
  regenerateAppKey: (
    keyId: string,
    userId: string | null,
  ) => Promise<{ key: string; keyPrefix: string } | null>;
  deleteAppKey: (keyId: string, userId: string | null) => Promise<boolean>;
  setAppKeyCap: (keyId: string, cap: number | null) => Promise<boolean>;
  getAgents: (filter: FilterQuery<unknown>, select?: string) => Promise<AgentRow[]>;
  findUsers: (filter: FilterQuery<IUser>, select?: string) => Promise<IUser[]>;
  aggregateAppKeyUsage: (scope: {
    keyIds: string[];
    since: Date;
  }) => Promise<{ byAgent: AppKeyAgentUsageRow[]; byKey: AppKeyUsageRow[] }>;
  /** Holds `manage:agents`, the capability that manages every dashboard key today. */
  isAgentAdmin: (user: IUser) => Promise<boolean>;
  /** Token transactions are recorded; without them usage cannot be counted. */
  usageAvailable: () => Promise<boolean>;
  defaultDailyTokenCap: number;
}

type Handler = (req: ServerRequest, res: Response) => Promise<Response>;

const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOWS = new Set([7, 30, 90]);
const DEFAULT_WINDOW = 30;
const NAME_MAX = 100;
const CAP_MIN = 10_000;

const iso = (date?: Date | null): string | null => (date ? new Date(date).toISOString() : null);
const NO_USAGE = { tokensIn: 0, tokensOut: 0, conversations: 0, users: 0 };

/** Name 1–100 characters; audience an Entra app id, or empty for "anyone". Sends the 400 itself. */
function readKeyForm(
  body: unknown,
  res: Response,
): { name: string; audience: string | null } | null {
  const form = (body ?? {}) as { name?: unknown; audience?: unknown };
  const name = typeof form.name === 'string' ? form.name.trim() : '';
  if (name === '' || name.length > NAME_MAX) {
    res.status(400).json({ error: `Name must be 1 to ${NAME_MAX} characters`, field: 'name' });
    return null;
  }
  const raw = typeof form.audience === 'string' ? form.audience.trim().toLowerCase() : '';
  if (raw !== '' && !APP_ID_PATTERN.test(raw)) {
    res
      .status(400)
      .json({ error: 'Audience must be an Entra application (client) id', field: 'audience' });
    return null;
  }
  if (form.audience != null && typeof form.audience !== 'string') {
    res.status(400).json({ error: 'Audience must be a string or null', field: 'audience' });
    return null;
  }
  return { name, audience: raw === '' ? null : raw };
}

/** The API keys panel: a signed-in user's app keys with their usage; admins see everyone's. */
export function createAppKeyHandlers(
  deps: AppKeyHandlerDeps,
): Record<
  | 'listAppKeys'
  | 'createAppKey'
  | 'updateAppKey'
  | 'regenerateAppKey'
  | 'revokeAppKey'
  | 'setAppKeyCap',
  Handler
> {
  function toAppKey(
    key: AppKeyRecord,
    callerId: string,
    agents: Map<string, AgentRow>,
    usage: { byKey: Map<string, AppKeyUsageRow>; byAgent: Map<string, AppKeyAgentUsageRow> },
    owners?: Map<string, string>,
  ): AppKey {
    const keyUsage = usage.byKey.get(key.id) ?? NO_USAGE;
    const appAgents: AppKeyAgent[] = [];
    for (const agentId of key.agentIds) {
      const agent = agents.get(agentId);
      if (agent == null) {
        continue;
      }
      const agentUsage = usage.byAgent.get(`${key.id}:${agentId}`) ?? NO_USAGE;
      appAgents.push({
        id: agent.id,
        name: agent.name ?? '',
        model: agent.model ?? '',
        documents: agent.tool_resources?.context?.file_ids?.length ?? 0,
        tokensIn: agentUsage.tokensIn,
        tokensOut: agentUsage.tokensOut,
        conversations: agentUsage.conversations,
      });
    }
    return {
      id: key.id,
      name: key.name,
      keyPrefix: key.keyPrefix,
      audience: key.audience ?? null,
      lastUsedAt: iso(key.lastUsedAt),
      createdAt: iso(key.createdAt) ?? '',
      mine: key.userId === callerId,
      ...(owners ? { owner: { id: key.userId, name: owners.get(key.userId) ?? '' } } : {}),
      dailyTokenCap: appKeyCap(key, deps.defaultDailyTokenCap),
      capIsDefault: key.dailyTokenCap == null,
      tokensToday: appKeyTokensToday(key),
      tokensIn: keyUsage.tokensIn,
      tokensOut: keyUsage.tokensOut,
      conversations: keyUsage.conversations,
      users: keyUsage.users,
      agents: appAgents,
    };
  }

  /** The key, if the caller owns it or is an admin; `null` answers 404 either way. */
  async function reachableKey(req: ServerRequest): Promise<AppKeyRecord | null> {
    const keyId = (req.params as { key_id?: unknown }).key_id;
    if (typeof keyId !== 'string' || !isValidObjectIdString(keyId) || req.user == null) {
      return null;
    }
    const key = await deps.getAppKey(keyId);
    if (key == null) {
      return null;
    }
    return key.userId === String(req.user._id) || (await deps.isAgentAdmin(req.user)) ? key : null;
  }

  const notFound = (res: Response) => res.status(404).json({ error: 'API key not found' });

  return {
    async listAppKeys(req, res) {
      if (req.user == null) {
        return res.status(401).json({ error: 'Unauthorized' });
      }
      try {
        const isAdmin = await deps.isAgentAdmin(req.user);
        const all = req.query.view === 'admin';
        if (all && !isAdmin) {
          return res.status(403).json({ error: 'Forbidden' });
        }
        const days = Number(req.query.days);
        const window = WINDOWS.has(days) ? days : DEFAULT_WINDOW;
        const keys = await deps.listAppKeys(all ? {} : { userId: String(req.user._id) });
        const usageAvailable = await deps.usageAvailable();
        const usage = usageAvailable
          ? await deps.aggregateAppKeyUsage({
              keyIds: keys.map((key) => key.id),
              since: new Date(Date.now() - window * DAY_MS),
            })
          : { byKey: [], byAgent: [] };
        const agentIds = [...new Set(keys.flatMap((key) => key.agentIds))];
        const agents =
          agentIds.length > 0
            ? await deps.getAgents({ id: { $in: agentIds } }, 'id name model tool_resources')
            : [];
        let owners: Map<string, string> | undefined;
        if (all) {
          const users = await deps.findUsers(
            { _id: { $in: [...new Set(keys.map((key) => key.userId))] } },
            'name email',
          );
          owners = new Map(users.map((user) => [String(user._id), user.name || user.email || '']));
        }
        const folded = {
          byKey: new Map(usage.byKey.map((row) => [row.apiKeyId, row])),
          byAgent: new Map(usage.byAgent.map((row) => [`${row.apiKeyId}:${row.agentId}`, row])),
        };
        const byId = new Map(agents.map((agent) => [agent.id, agent]));
        return res.status(200).json({
          keys: keys.map((key) => toAppKey(key, String(req.user?._id), byId, folded, owners)),
          usageAvailable,
          defaultDailyTokenCap: deps.defaultDailyTokenCap,
          isAdmin,
        });
      } catch (error) {
        logger.error('[appKeys] list error:', error);
        return res.status(500).json({ error: 'Failed to load API keys' });
      }
    },

    async createAppKey(req, res) {
      if (req.user == null) {
        return res.status(401).json({ error: 'Unauthorized' });
      }
      const form = readKeyForm(req.body, res);
      if (form == null) {
        return res;
      }
      try {
        const created = await deps.createAgentApiKey({
          userId: String(req.user._id),
          name: form.name,
          kind: 'app',
          ...(form.audience ? { audience: form.audience } : {}),
        });
        const record: AppKeyRecord = {
          ...created,
          userId: String(req.user._id),
          kind: 'app',
          agentIds: [],
          fileIds: [],
          usageTokens: 0,
        };
        const empty = { byKey: new Map(), byAgent: new Map() };
        return res
          .status(201)
          .json({ key: created.key, appKey: toAppKey(record, record.userId, new Map(), empty) });
      } catch (error) {
        logger.error('[appKeys] create error:', error);
        return res.status(500).json({ error: 'Failed to create API key' });
      }
    },

    async updateAppKey(req, res) {
      const keyId = (req.params as { key_id?: unknown }).key_id;
      if (req.user == null) {
        return res.status(401).json({ error: 'Unauthorized' });
      }
      if (typeof keyId !== 'string' || !isValidObjectIdString(keyId)) {
        return notFound(res);
      }
      const form = readKeyForm(req.body, res);
      if (form == null) {
        return res;
      }
      try {
        /** Admins stop keys but never edit someone else's, so this is owner-only. */
        const updated = await deps.updateAppKey(keyId, String(req.user._id), form);
        return updated ? res.status(200).json({ updated: true }) : notFound(res);
      } catch (error) {
        logger.error('[appKeys] update error:', error);
        return res.status(500).json({ error: 'Failed to update API key' });
      }
    },

    async regenerateAppKey(req, res) {
      try {
        const key = await reachableKey(req);
        if (key == null) {
          return notFound(res);
        }
        const fresh = await deps.regenerateAppKey(key.id, null);
        return fresh ? res.status(200).json(fresh) : notFound(res);
      } catch (error) {
        logger.error('[appKeys] regenerate error:', error);
        return res.status(500).json({ error: 'Failed to regenerate API key' });
      }
    },

    async revokeAppKey(req, res) {
      try {
        const key = await reachableKey(req);
        if (key == null) {
          return notFound(res);
        }
        /** The key's agents stay: they are the owner's ordinary agents. */
        return (await deps.deleteAppKey(key.id, null))
          ? res.status(200).json({ deleted: true })
          : notFound(res);
      } catch (error) {
        logger.error('[appKeys] revoke error:', error);
        return res.status(500).json({ error: 'Failed to revoke API key' });
      }
    },

    async setAppKeyCap(req, res) {
      if (req.user == null) {
        return res.status(401).json({ error: 'Unauthorized' });
      }
      try {
        if (!(await deps.isAgentAdmin(req.user))) {
          return res.status(403).json({ error: 'Forbidden' });
        }
        const keyId = (req.params as { key_id?: unknown }).key_id;
        if (typeof keyId !== 'string' || !isValidObjectIdString(keyId)) {
          return notFound(res);
        }
        const cap = (req.body as { dailyTokenCap?: unknown } | undefined)?.dailyTokenCap;
        if (cap !== null && (typeof cap !== 'number' || !Number.isInteger(cap) || cap < CAP_MIN)) {
          return res.status(400).json({
            error: `The daily cap must be a whole number of at least ${CAP_MIN} tokens, or null for the default`,
            field: 'dailyTokenCap',
          });
        }
        return (await deps.setAppKeyCap(keyId, cap))
          ? res.status(200).json({ updated: true })
          : notFound(res);
      } catch (error) {
        logger.error('[appKeys] cap error:', error);
        return res.status(500).json({ error: 'Failed to change the daily cap' });
      }
    },
  };
}
