import { logger } from '@librechat/data-schemas';
import {
  ADMIN_ONLY_PROVIDERS,
  RETIRED_MODELS,
  TEST_MODELS,
  SystemRoles,
} from 'librechat-data-provider';
import type { AgentApiKeyValidation, AppConfig, IUser } from '@librechat/data-schemas';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { JwtPayload } from 'jsonwebtoken';
import { AUTO_MODELS, AUTO_PROVIDER } from '../agents/auto';
import { getOpenIdEmail } from '../auth/openid';

/** The student's Illinois ID token, issued to the caller site's own Entra app. */
export const USER_TOKEN_HEADER = 'x-gieschat-user-token';
const DASHBOARD_ORIGIN = 'dashboard';
const AGENT_ID_PREFIX = 'agent_';
/** OpenAI's name for the caller's own id for its end user. */
const USER_MAX = 128;
/** What an app sends as `model` to put an agent on Auto. */
export const AUTO_MODEL_ID = 'auto';
export const DEFAULT_DAILY_TOKEN_CAP = 1_000_000;
const CAP_TIME_ZONE = 'America/Chicago';

export interface AllowedModel {
  model: string;
  provider: string;
}

export interface AgentKeyContext {
  id: string;
  name: string;
  /** The agent this turn runs; `''` on an app key's GET calls, which pick none. */
  agentId: string;
  /** `agent`: a dashboard key for one agent. `app`: one key per app, for the agents it made. */
  kind: 'agent' | 'app';
  /** App keys: every agent the key made, for `GET /v1/models`. */
  agents: { id: string; name: string }[];
  /** An anyone key called without `user`: every user of the app shares one guest. */
  sharedUser: boolean;
  /** Anyone app keys: the app's own id for its user (`null` = shared), until the guest step. */
  appUser?: string | null;
  /** Anyone app keys: the chat's agent, which the guest is given VIEW on. */
  viewAgent?: KeyAgent;
  /** What the caller sent in `model`; `null` = the agent's own model. */
  requestedModel: string | null;
  /** The resolved override for this turn; `null` = the agent's own model. */
  model: AllowedModel | null;
  allowedModels: AllowedModel[];
}

export interface AgentKeyRequest extends Request {
  user?: IUser & { id: string };
  agentKey?: AgentKeyContext;
  config?: AppConfig;
}

export type AgentKeyMiddleware = (
  req: AgentKeyRequest,
  res: Response,
  next: NextFunction,
) => Promise<Response | void>;

export interface AgentKeyModelEntry {
  id: string;
  object: 'model';
  created: number;
  owned_by: string;
  /** App keys only: an agent to chat with, or a model to give an agent. */
  type?: 'agent' | 'model';
  name?: string;
}

type KeyAgent = {
  _id: unknown;
  id: string;
  name?: string | null;
  author?: unknown;
  createdVia?: string;
};

export interface AgentKeyAuthDeps {
  validateAgentApiKey: (apiKey: string) => Promise<AgentApiKeyValidation | null>;
  getAgent: (filter: { id: string }) => Promise<{
    _id: unknown;
    id: string;
    author?: unknown;
    createdVia?: string;
  } | null>;
  /** Verifies an ID token from GiesChat's tenant issued to `audience`; throws when it is not. */
  verifyUserToken: (token: string, audience: string) => Promise<JwtPayload>;
  findUser: (filter: Record<string, unknown>) => Promise<IUser | null>;
  createUser: (data: Partial<IUser>) => Promise<IUser>;
  /** Whether the user can already open the agent, through any grant (owner, co-admin, class share). */
  canViewAgent: (params: { userId: string; role?: string; agentDbId: unknown }) => Promise<boolean>;
  /**
   * AGENT_VIEWER grant, as /embed gives its guests: lets the student open the chat. It is an
   * upsert that replaces the user's bits, so it runs only when `canViewAgent` says no.
   */
  grantAgentView: (params: {
    userId: string;
    agentDbId: unknown;
    grantedBy: string;
  }) => Promise<void>;
  /** GiesChat's own SSO issuer, stamped on accounts made here so the student's real sign-in links. */
  openidIssuer?: string;
  /** App keys: their agents, by id. */
  getAgents?: (filter: Record<string, unknown>, select?: string) => Promise<KeyAgent[]>;
  /**
   * App keys without Illinois sign-in: the guest account for (key, `user`); `null` = shared.
   * With `create` false it only looks one up, and resolves `null` when there is none.
   */
  findOrCreateApiGuest?: (
    keyId: string,
    user: string | null,
    create?: boolean,
  ) => Promise<IUser | null>;
  /** App keys: tokens a day when the key has no admin override. */
  defaultDailyTokenCap?: number;
}

/** YYYY-MM-DD in Central time, the day an app key's cap counts. */
export function chicagoDay(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: CAP_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function appKeyCap(
  key: Pick<AgentApiKeyValidation, 'dailyTokenCap'>,
  defaultCap: number = DEFAULT_DAILY_TOKEN_CAP,
): number {
  return key.dailyTokenCap ?? defaultCap;
}

export function appKeyTokensToday(
  key: Pick<AgentApiKeyValidation, 'usageDay' | 'usageTokens'>,
  day: string = chicagoDay(),
): number {
  return key.usageDay === day ? (key.usageTokens ?? 0) : 0;
}

export function sendApiError(
  res: Response,
  status: number,
  code: string,
  message: string,
  type = 'invalid_request_error',
): Response {
  return res.status(status).json({ error: { message, type, code } });
}

const isDuplicateKey = (error: unknown): boolean =>
  (error as { code?: number } | null)?.code === 11000;

/**
 * An email match is the same person only on an SSO account not tied to another directory
 * object. A password account that registered the address could belong to anyone.
 */
const sameStudent = (user: IUser | null, oid: string): IUser | null =>
  user != null &&
  user.provider === 'openid' &&
  (user.idOnTheSource == null || user.idOnTheSource === oid)
    ? user
    : null;

/**
 * Matches by `oid`, the directory object id, which is the same for every Entra app; `sub`
 * differs per app, so it can never link a site's token to the GiesChat account.
 */
async function findOrCreateStudent(
  deps: AgentKeyAuthDeps,
  payload: JwtPayload,
  oid: string,
): Promise<IUser | null> {
  const byOid = await deps.findUser({ idOnTheSource: oid });
  if (byOid != null) {
    return byOid;
  }
  const email = getOpenIdEmail(payload, 'agentKeyAuth')?.trim().toLowerCase();
  if (!email) {
    return null;
  }
  const byEmail = await deps.findUser({ email });
  if (byEmail != null) {
    return sameStudent(byEmail, oid);
  }
  try {
    /** No `openidId`: it is per app, so the student's first real sign-in fills in GiesChat's own. */
    return await deps.createUser({
      provider: 'openid',
      email,
      emailVerified: true,
      name: typeof payload.name === 'string' && payload.name ? payload.name : email,
      username: email.split('@')[0],
      idOnTheSource: oid,
      role: SystemRoles.USER,
      ...(deps.openidIssuer ? { openidIssuer: deps.openidIssuer } : {}),
    });
  } catch (error) {
    if (isDuplicateKey(error)) {
      return sameStudent(await deps.findUser({ email }), oid);
    }
    throw error;
  }
}

/**
 * The signed-in student behind an Illinois key, from their ID token for the key's site app.
 * Sends the error and returns `null` when there is none.
 */
async function studentFromToken(
  deps: AgentKeyAuthDeps,
  req: AgentKeyRequest,
  res: Response,
  key: AgentApiKeyValidation,
): Promise<IUser | null> {
  const token = req.headers[USER_TOKEN_HEADER];
  if (typeof token !== 'string' || token === '' || !key.audience) {
    sendApiError(
      res,
      401,
      'invalid_user_token',
      "Send the student's Illinois ID token in the X-GiesChat-User-Token header",
    );
    return null;
  }
  let payload: JwtPayload;
  try {
    payload = await deps.verifyUserToken(token, key.audience);
  } catch (error) {
    logger.warn(`[agentKeyAuth] student token rejected for key ${String(key.keyId)}`, error);
    sendApiError(
      res,
      401,
      'invalid_user_token',
      'The student token is expired, or was not issued to the app this key accepts',
    );
    return null;
  }
  const oid = typeof payload.oid === 'string' ? payload.oid : '';
  if (oid === '') {
    sendApiError(res, 401, 'invalid_user_token', 'The student token has no oid claim');
    return null;
  }
  const user = await findOrCreateStudent(deps, payload, oid);
  if (user == null) {
    sendApiError(
      res,
      401,
      'invalid_user_token',
      'This Illinois account cannot be matched to a GiesChat user',
    );
  }
  return user;
}

async function ensureView(
  deps: Pick<AgentKeyAuthDeps, 'canViewAgent' | 'grantAgentView'>,
  user: IUser,
  agent: KeyAgent,
): Promise<void> {
  const userId = String(user._id);
  if (!(await deps.canViewAgent({ userId, role: user.role, agentDbId: agent._id }))) {
    await deps.grantAgentView({
      userId,
      agentDbId: agent._id,
      grantedBy: String(agent.author ?? userId),
    });
  }
}

/**
 * App keys: the chat picks one of the key's agents with `model`; the user is the Illinois
 * student (key with an Entra app id) or a guest per `user` (anyone key). Always answers or
 * sets `req.agentKey`, so an app key never reaches upstream auth as its owner.
 */
async function authenticateAppKey(
  deps: AgentKeyAuthDeps,
  key: AgentApiKeyValidation,
  req: AgentKeyRequest,
  res: Response,
  next: NextFunction,
): Promise<Response | void> {
  if (deps.getAgents == null || deps.findOrCreateApiGuest == null) {
    throw new Error('App keys are not wired');
  }
  const isChat = req.method !== 'GET';
  /** `GET /models` is part of setting up: it needs the key alone, never an end user. */
  const listing = !isChat && (req.path ?? '').startsWith('/models');
  const body = (req.body ?? {}) as Record<string, unknown>;

  if (isChat && appKeyTokensToday(key) >= appKeyCap(key, deps.defaultDailyTokenCap)) {
    return sendApiError(
      res,
      429,
      'daily_cap_reached',
      "This app has used today's AI allowance. It resets at midnight Central time.",
      'rate_limit_error',
    );
  }

  const agents = await deps.getAgents(
    { id: { $in: key.agentIds ?? [] }, createdVia: DASHBOARD_ORIGIN },
    '_id id name author createdVia',
  );
  let agent: KeyAgent | null = null;
  if (isChat) {
    const model = typeof body.model === 'string' ? body.model.trim() : '';
    agent = agents.find((entry) => entry.id === model) ?? null;
    if (agent == null) {
      return sendApiError(
        res,
        404,
        'model_not_found',
        `Not one of this key's agents: ${model}. GET /v1/models lists them.`,
      );
    }
  }

  const context: AgentKeyContext = {
    id: String(key.keyId),
    name: key.name,
    agentId: agent?.id ?? '',
    kind: 'app',
    agents: agents.map((entry) => ({ id: entry.id, name: entry.name ?? '' })),
    sharedUser: false,
    requestedModel: null,
    model: null,
    allowedModels: [],
  };
  const setUser = (user: IUser) => {
    user.id = String(user._id);
    req.user = user as IUser & { id: string };
  };

  if (listing) {
    const owner = await deps.findUser({ _id: key.userId });
    if (owner == null) {
      return sendApiError(res, 401, 'invalid_api_key', "This key's owner no longer exists");
    }
    setUser(owner);
    req.agentKey = { ...context, sharedUser: true };
    return next();
  }

  if (key.audience) {
    const student = await studentFromToken(deps, req, res, key);
    if (student == null) {
      return;
    }
    if (agent != null) {
      await ensureView(deps, student, agent);
    }
    setUser(student);
  } else {
    const token = req.headers[USER_TOKEN_HEADER];
    if (typeof token === 'string' && token !== '') {
      return sendApiError(
        res,
        400,
        'user_token_not_accepted',
        'This key has no Illinois sign-in, so it does not check user tokens. Send `user` instead.',
      );
    }
    const query = (req.query ?? {}) as Record<string, unknown>;
    const raw = isChat ? body.user : query.user;
    if (raw != null && (typeof raw !== 'string' || raw === '' || raw.length > USER_MAX)) {
      return sendApiError(
        res,
        400,
        'invalid_user',
        `user must be a string of 1 to ${USER_MAX} characters`,
      );
    }
    /** The guest account is found or made by `createAgentKeyGuest`, after the rate limiters. */
    context.appUser = (raw as string | undefined) ?? null;
    context.sharedUser = raw == null;
    context.viewAgent = agent ?? undefined;
  }

  if (isChat) {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { manualSkills, ephemeralAgent, user: _appUser, ...callerBody } = body;
    req.body = { ...callerBody, model: agent?.id };
  }
  req.agentKey = context;
  return next();
}

/**
 * Anyone app keys: the guest account for (key, `user`). Runs after the rate limiters, so a
 * refused call never makes an account; a GET only looks one up, since a user who never
 * chatted has nothing to read.
 */
export function createAgentKeyGuest(
  deps: Pick<AgentKeyAuthDeps, 'findOrCreateApiGuest' | 'canViewAgent' | 'grantAgentView'>,
): AgentKeyMiddleware {
  return async (req, res, next) => {
    const agentKey = req.agentKey;
    if (agentKey?.kind !== 'app' || req.user != null) {
      return next();
    }
    try {
      if (deps.findOrCreateApiGuest == null) {
        throw new Error('App keys are not wired');
      }
      const guest = await deps.findOrCreateApiGuest(
        agentKey.id,
        agentKey.appUser ?? null,
        req.method !== 'GET',
      );
      if (guest == null) {
        return sendApiError(
          res,
          404,
          'response_not_found',
          'Nothing found for this user',
          'not_found',
        );
      }
      if (agentKey.viewAgent != null) {
        await ensureView(deps, guest, agentKey.viewAgent);
      }
      guest.id = String(guest._id);
      req.user = guest as IUser & { id: string };
      return next();
    } catch (error) {
      logger.error('[agentKeyGuest] error resolving the app user', error);
      return sendApiError(
        res,
        500,
        'internal_error',
        'Internal server error during authentication',
        'server_error',
      );
    }
  };
}

/**
 * Dashboard site keys and app keys. A dashboard management key is refused: it edits and
 * reads its agent and never chats. Anything else (no bearer, an unknown key, an upstream
 * per-user key) falls through to upstream auth, which `interface.remoteAgents` keeps
 * switched off.
 */
export function createAgentKeyAuth(deps: AgentKeyAuthDeps): AgentKeyMiddleware {
  return async (req, res, next) => {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      return next();
    }
    try {
      const key = await deps.validateAgentApiKey(header.slice(7).trim());
      if (key?.kind === 'app') {
        return await authenticateAppKey(deps, key, req, res, next);
      }
      if (key?.kind === 'manage') {
        return sendApiError(
          res,
          403,
          'manage_key',
          "This key manages its agent and can't chat with it. To chat with an agent from an app, make a key on GiesChat's API keys page.",
          'permission_error',
        );
      }
      if (key?.agentId == null) {
        return next();
      }

      const agent = await deps.getAgent({ id: key.agentId });
      if (agent == null || agent.createdVia !== DASHBOARD_ORIGIN) {
        return sendApiError(res, 401, 'invalid_api_key', "This key's agent no longer exists");
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const rawModel = typeof body.model === 'string' ? body.model.trim() : '';
      const requested = rawModel === '' || rawModel === key.agentId ? null : rawModel;
      if (requested?.startsWith(AGENT_ID_PREFIX)) {
        return sendApiError(
          res,
          403,
          'key_wrong_agent',
          'This key only works with its own agent',
          'permission_error',
        );
      }

      const user = await studentFromToken(deps, req, res, key);
      if (user == null) {
        return;
      }
      await ensureView(deps, user, agent);

      user.id = String(user._id);
      req.user = user as IUser & { id: string };
      /**
       * The controllers keep reading the agent id from `model`; the override travels
       * separately. `manualSkills` and `ephemeralAgent` would let a site prime the student's
       * own skills (and their tools) into the turn, so they never pass through.
       */
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { manualSkills, ephemeralAgent, ...callerBody } = body;
      req.body = { ...callerBody, model: key.agentId };
      req.agentKey = {
        id: String(key.keyId),
        name: key.name,
        agentId: key.agentId,
        kind: 'agent',
        agents: [],
        sharedUser: false,
        requestedModel: requested,
        model: null,
        allowedModels: [],
      };
      return next();
    } catch (error) {
      logger.error('[agentKeyAuth] error authenticating agent key', error);
      return sendApiError(
        res,
        500,
        'internal_error',
        'Internal server error during authentication',
        'server_error',
      );
    }
  };
}

/**
 * What an API key may pick: configured models of the allowed providers, minus retired and test
 * ones and admin-only providers (an agent already put on one keeps running on it).
 */
export function resolveAllowedModels(
  modelsConfig: Record<string, string[] | undefined>,
  providers: string[],
): AllowedModel[] {
  const allowed: AllowedModel[] = [];
  for (const provider of providers.length > 0 ? providers : Object.keys(modelsConfig)) {
    if (ADMIN_ONLY_PROVIDERS.has(provider)) {
      continue;
    }
    for (const model of modelsConfig[provider] ?? []) {
      if (!RETIRED_MODELS.has(model) && !TEST_MODELS.has(model)) {
        allowed.push({ model, provider });
      }
    }
  }
  return allowed;
}

/** Auto is offered only when every model it may pick is. */
export const autoAvailable = (allowed: AllowedModel[]): boolean =>
  Object.values(AUTO_MODELS).every((model) =>
    allowed.some((entry) => entry.model === model && entry.provider === AUTO_PROVIDER),
  );

/** Runs after `configMiddleware`, which the models config needs. */
export function createAgentKeyModel(deps: {
  getModelsConfig: (req: Request) => Promise<Record<string, string[] | undefined>>;
}): AgentKeyMiddleware {
  return async (req, res, next) => {
    const agentKey = req.agentKey;
    if (agentKey == null) {
      return next();
    }
    try {
      const providers = (req.config?.endpoints?.agents?.allowedProviders ?? []) as string[];
      agentKey.allowedModels = resolveAllowedModels(await deps.getModelsConfig(req), providers);
      if (agentKey.requestedModel != null) {
        const match = agentKey.allowedModels.find(
          (entry) => entry.model === agentKey.requestedModel,
        );
        if (match == null) {
          return sendApiError(
            res,
            404,
            'model_not_found',
            `Model not available: ${agentKey.requestedModel}. GET /v1/models lists the allowed models.`,
          );
        }
        agentKey.model = match;
      }
      return next();
    } catch (error) {
      logger.error('[agentKeyModel] error resolving models', error);
      return sendApiError(res, 500, 'internal_error', 'Could not load models', 'server_error');
    }
  };
}

export function skipIfAgentKey(handler: RequestHandler): RequestHandler {
  return (req, res, next) =>
    (req as AgentKeyRequest).agentKey != null ? next() : handler(req, res, next);
}

const toModelEntry = (entry: AllowedModel): AgentKeyModelEntry => ({
  id: entry.model,
  object: 'model',
  created: 0,
  owned_by: entry.provider,
});

const toAgentEntry = (agent: { id: string; name: string }): AgentKeyModelEntry => ({
  id: agent.id,
  object: 'model',
  created: 0,
  owned_by: 'gieschat',
  type: 'agent',
  name: agent.name,
});

/**
 * `GET /v1/models`. A per-agent key: the models it may pick, never other agents. An app key:
 * its agents (chat with these), then the models an agent may be given.
 */
export function agentKeyModelList(agentKey: AgentKeyContext): {
  object: 'list';
  data: AgentKeyModelEntry[];
} {
  if (agentKey.kind === 'app') {
    return {
      object: 'list',
      data: [
        ...agentKey.agents.map(toAgentEntry),
        ...[
          ...(autoAvailable(agentKey.allowedModels)
            ? [{ model: AUTO_MODEL_ID, provider: AUTO_PROVIDER }]
            : []),
          ...agentKey.allowedModels,
        ].map((entry) => ({
          ...toModelEntry(entry),
          type: 'model' as const,
        })),
      ],
    };
  }
  return { object: 'list', data: agentKey.allowedModels.map(toModelEntry) };
}

export function agentKeyModelEntry(
  agentKey: AgentKeyContext,
  model: string,
): AgentKeyModelEntry | null {
  return agentKeyModelList(agentKey).data.find((entry) => entry.id === model) ?? null;
}
