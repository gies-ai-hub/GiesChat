import { logger } from '@librechat/data-schemas';
import type { IUser } from '@librechat/data-schemas';
import type { NextFunction, Request, Response } from 'express';
import type { AllowedModel } from './agentKeyAuth';
import { AUTO_MODEL_ID, autoAvailable, resolveAllowedModels } from './agentKeyAuth';
import { AUTO_MODELS, AUTO_PROVIDER } from '../agents/auto';

const DASHBOARD_ORIGIN = 'dashboard';
const CONTEXT = 'context';

/** What an app may set on an agent; the builder sets everything else, or nothing does. */
const AGENT_FIELDS = new Set([
  'name',
  'description',
  'instructions',
  'model',
  'model_parameters',
  'conversation_starters',
]);

export interface AppKeyScope {
  id: string;
  name: string;
  agentIds: string[];
  fileIds: string[];
  /** A dashboard management key: its one agent and every document on it; no create or delete. */
  manage?: boolean;
  /** Its maker reaches the agent only through `manage:agents`, so dashboard reads use the Admin view. */
  adminView?: boolean;
}

export interface AppKeyRequest extends Request {
  user?: IUser & { id: string };
  appKey?: AppKeyScope;
  config?: { endpoints?: { agents?: { allowedProviders?: unknown[] } } };
  /** Set by multer's storage: the id the upload is saved under. */
  file_id?: string;
}

type Handler = (req: AppKeyRequest, res: Response) => Promise<unknown>;

/** The dashboard's own handlers, run with the key's owner as `req.user`. */
export interface AppKeyDashboardHandlers {
  analytics: Handler;
  topics: Handler;
  listConversations: Handler;
  getTranscript: Handler;
  saveWebsite: Handler;
}

/** How a person manages one dashboard agent: as author or co-admin, through `manage:agents`, or not. */
export type KeyAgentAccess = 'member' | 'admin' | null;
type Row = Record<string, unknown>;
type AgentRow = Row & { id: string; tool_resources?: { context?: { file_ids?: string[] } } };
type FileRow = Row & { file_id: string };

export interface AppAgentDeps {
  getAgent: (filter: { id: string }) => Promise<AgentRow | null>;
  getAgents: (filter: Row) => Promise<AgentRow[]>;
  getFiles: (filter: Row) => Promise<FileRow[]>;
  getModelsConfig: (req: AppKeyRequest) => Promise<Record<string, string[] | undefined>>;
  /** The agent builder's own controller handlers, run with the key's owner as `req.user`. */
  builder: { create: Handler; update: Handler; delete: Handler };
  /** The builder's document upload (`context`), already run through the upload checks. */
  processUpload: (req: AppKeyRequest, metadata: Row) => Promise<{ status: number; body: unknown }>;
  removeAgentFile: (params: { agent_id: string; file_id: string }) => Promise<void>;
  addAppKeyRef: (keyId: string, field: 'agentIds' | 'fileIds', id: string) => Promise<void>;
  removeAppKeyRef: (keyId: string, field: 'agentIds' | 'fileIds', id: string) => Promise<void>;
  /** Documents one agent may hold: the dashboard builder's own limit, enforced here on the server. */
  documentLimit: number;
  dashboard: AppKeyDashboardHandlers;
}

function fail(
  res: Response,
  status: number,
  code: string,
  message: string,
  extra: Row = {},
): Response {
  const type = status >= 500 ? 'server_error' : 'invalid_request_error';
  return res.status(status).json({ error: { message, type, code, ...extra } });
}

const isPlainObject = (value: unknown): value is Row =>
  value != null && typeof value === 'object' && !Array.isArray(value);

/** The allowed fields, or the first field an app may not set, named so the app learns at once. */
export function pickAgentFields(body: unknown): { fields: Row } | { error: string } {
  if (!isPlainObject(body)) {
    return { error: 'body' };
  }
  for (const field of Object.keys(body)) {
    if (!AGENT_FIELDS.has(field)) {
      return { error: field };
    }
  }
  const params = body.model_parameters;
  if (params !== undefined) {
    if (!isPlainObject(params)) {
      return { error: 'model_parameters' };
    }
    if ('web_search' in params) {
      return { error: 'model_parameters.web_search' };
    }
    /** A model here would win over `model` at chat time, past the allowed-model check. */
    if ('model' in params) {
      return { error: 'model_parameters.model' };
    }
  }
  return { fields: { ...body } };
}

/** Runs an Express handler against a response that only records what it sends. */
export async function callHandler(
  handler: Handler,
  req: AppKeyRequest,
): Promise<{ status: number; body: unknown }> {
  const sent = { status: 200, body: undefined as unknown };
  const res = {
    status(code: number) {
      sent.status = code;
      return res;
    },
    json(payload: unknown) {
      sent.body = payload;
      return res;
    },
    send(payload: unknown) {
      sent.body = payload;
      return res;
    },
    setHeader() {
      return res;
    },
  };
  await handler(req, res as unknown as Response);
  return sent;
}

const seconds = (date: unknown): number | null =>
  date ? Math.floor(new Date(date as string).getTime() / 1000) : null;

function publicFile(file: Row): Row {
  return {
    id: file.file_id,
    object: 'file',
    filename: file.filename,
    bytes: file.bytes,
    created_at: seconds(file.createdAt),
  };
}

function publicAgent(agent: Row, documents?: FileRow[]): Row {
  return {
    id: agent.id,
    object: 'agent',
    name: agent.name ?? null,
    description: agent.description ?? null,
    instructions: agent.instructions ?? null,
    model: agent.autoModel === true ? AUTO_MODEL_ID : agent.model,
    model_parameters: agent.model_parameters ?? {},
    conversation_starters: agent.conversation_starters ?? [],
    created_at: seconds(agent.createdAt),
    updated_at: seconds(agent.updatedAt),
    ...(documents ? { documents: documents.map(publicFile) } : {}),
  };
}

/** The builder's answer, as an API error. */
function builderError(res: Response, status: number, body: unknown): Response {
  const message =
    (body as { error?: unknown; message?: unknown } | null)?.error ??
    (body as { message?: unknown } | null)?.message;
  return fail(
    res,
    status,
    status >= 500 ? 'internal_error' : 'invalid_request',
    typeof message === 'string' ? message : 'The request could not be completed',
  );
}

/** Key-only routes: create, read, change and delete the agents an app key made, and their documents. */
export function createAppAgentHandlers(
  deps: AppAgentDeps,
): Record<
  | 'createAgent'
  | 'listAgents'
  | 'getAgent'
  | 'updateAgent'
  | 'deleteAgent'
  | 'uploadFile'
  | 'listFiles'
  | 'deleteFile'
  | 'analytics'
  | 'topics'
  | 'listConversations'
  | 'getConversation'
  | 'saveWebsite',
  (req: AppKeyRequest, res: Response) => Promise<Response>
> {
  const scope = (req: AppKeyRequest): AppKeyScope => req.appKey as AppKeyScope;

  /** Agents another key or the builder made answer exactly like missing ones. */
  async function ownAgent(req: AppKeyRequest, id: unknown): Promise<AgentRow | null> {
    if (typeof id !== 'string' || !scope(req).agentIds.includes(id)) {
      return null;
    }
    return deps.getAgent({ id });
  }

  const notFound = (req: AppKeyRequest, res: Response, id: unknown) =>
    fail(
      res,
      404,
      'agent_not_found',
      scope(req).manage
        ? `This key only works with its own agent, ${scope(req).agentIds[0]}`
        : `No agent ${String(id)} was made with this key`,
    );

  const manageOnly = (res: Response, message: string) =>
    fail(res, 403, 'manage_key', message, { type: 'permission_error' });

  async function allowedModel(req: AppKeyRequest, model: unknown): Promise<AllowedModel | null> {
    const providers = (req.config?.endpoints?.agents?.allowedProviders ?? []) as string[];
    const allowed = resolveAllowedModels(await deps.getModelsConfig(req), providers);
    if (model === AUTO_MODEL_ID) {
      return autoAvailable(allowed) ? { model: AUTO_MODELS.fast, provider: AUTO_PROVIDER } : null;
    }
    return allowed.find((entry) => entry.model === model) ?? null;
  }

  /** Field filter and model check shared by create and update; sends the error itself. */
  async function builderBody(req: AppKeyRequest, res: Response): Promise<Row | null> {
    const picked = pickAgentFields(req.body);
    if ('error' in picked) {
      fail(
        res,
        400,
        'unsupported_field',
        `"${picked.error}" can't be set through the API. Allowed: ${[...AGENT_FIELDS].join(', ')}.`,
        { param: picked.error },
      );
      return null;
    }
    const body = picked.fields;
    if (body.model !== undefined) {
      const match = await allowedModel(req, body.model);
      if (match == null) {
        fail(
          res,
          400,
          'model_not_allowed',
          `Model not available: ${String(body.model)}. GET /v1/models lists the allowed models.`,
          { param: 'model' },
        );
        return null;
      }
      /** Naming a model turns Auto off; `auto` keeps the fast model as its fallback. */
      body.autoModel = body.model === AUTO_MODEL_ID;
      body.model = match.model;
      body.provider = match.provider;
    }
    return body;
  }

  /** The builder handlers read only these; a fresh object keeps the API's own fields out. */
  const asOwner = (req: AppKeyRequest, params: Row, body?: Row) =>
    ({
      user: req.user,
      config: req.config,
      headers: req.headers,
      params,
      query: {},
      body,
    }) as unknown as AppKeyRequest;

  /** An app key sees the documents it uploaded; a management key sees all of its agent's. */
  async function keyDocuments(req: AppKeyRequest, agent: AgentRow): Promise<FileRow[]> {
    const own = scope(req).manage ? null : new Set(scope(req).fileIds);
    const ids = (agent.tool_resources?.[CONTEXT]?.file_ids ?? []).filter(
      (id) => own == null || own.has(id),
    );
    return ids.length > 0 ? deps.getFiles({ file_id: { $in: ids } }) : [];
  }

  const text = (value: unknown): string | undefined =>
    typeof value === 'string' ? value : undefined;

  /**
   * A dashboard handler on one of the key's agents, run as its owner. Its own scope check
   * still applies, and `view=admin` is added when the owner manages the agent only as an admin.
   */
  function viaDashboard(
    pick: (handlers: AppKeyDashboardHandlers) => Handler,
    query: (req: AppKeyRequest) => Record<string, string | undefined>,
    label: string,
    withBody = false,
  ) {
    return async (req: AppKeyRequest, res: Response): Promise<Response> => {
      try {
        const agent = await ownAgent(req, req.params.id);
        if (agent == null) {
          return notFound(req, res, req.params.id);
        }
        const ownerReq = asOwner(
          req,
          { ...req.params, agent_id: agent.id },
          withBody ? (req.body as Row) : undefined,
        );
        ownerReq.query = {
          ...query(req),
          ...(scope(req).adminView ? { view: 'admin' } : {}),
        } as AppKeyRequest['query'];
        const { status, body } = await callHandler(pick(deps.dashboard), ownerReq);
        return status < 400 ? res.status(status).json(body) : builderError(res, status, body);
      } catch (error) {
        logger.error(`[appAgents] ${label} error:`, error);
        return fail(res, 500, 'internal_error', `Could not ${label}`);
      }
    };
  }

  const usageQuery = (req: AppKeyRequest) => ({
    agentId: req.params.id,
    days: text(req.query.days),
    source: text(req.query.source),
  });

  return {
    async createAgent(req, res) {
      if (scope(req).manage) {
        return manageOnly(
          res,
          "A dashboard key works on its own agent and can't create agents. Make an app key on the API keys page.",
        );
      }
      try {
        const body = await builderBody(req, res);
        if (body == null) {
          return res;
        }
        if (body.model === undefined) {
          return fail(res, 400, 'missing_model', 'model is required', { param: 'model' });
        }
        const { status, body: agent } = await callHandler(
          deps.builder.create,
          asOwner(req, {}, { ...body, createdVia: DASHBOARD_ORIGIN }),
        );
        if (status !== 201) {
          return builderError(res, status, agent);
        }
        await deps.addAppKeyRef(scope(req).id, 'agentIds', (agent as AgentRow).id);
        return res.status(201).json(publicAgent(agent as Row));
      } catch (error) {
        logger.error('[appAgents] create error:', error);
        return fail(res, 500, 'internal_error', 'Could not create the agent');
      }
    },

    async listAgents(req, res) {
      try {
        const agents = await deps.getAgents({ id: { $in: scope(req).agentIds } });
        return res.json({ object: 'list', data: agents.map((agent) => publicAgent(agent)) });
      } catch (error) {
        logger.error('[appAgents] list error:', error);
        return fail(res, 500, 'internal_error', 'Could not list the agents');
      }
    },

    async getAgent(req, res) {
      try {
        const agent = await ownAgent(req, req.params.id);
        if (agent == null) {
          return notFound(req, res, req.params.id);
        }
        return res.json(publicAgent(agent, await keyDocuments(req, agent)));
      } catch (error) {
        logger.error('[appAgents] get error:', error);
        return fail(res, 500, 'internal_error', 'Could not read the agent');
      }
    },

    async updateAgent(req, res) {
      try {
        if ((await ownAgent(req, req.params.id)) == null) {
          return notFound(req, res, req.params.id);
        }
        const body = await builderBody(req, res);
        if (body == null) {
          return res;
        }
        const { status, body: agent } = await callHandler(
          deps.builder.update,
          asOwner(req, { id: req.params.id }, body),
        );
        return status === 200
          ? res.json(publicAgent(agent as Row))
          : builderError(res, status, agent);
      } catch (error) {
        logger.error('[appAgents] update error:', error);
        return fail(res, 500, 'internal_error', 'Could not update the agent');
      }
    },

    async deleteAgent(req, res) {
      if (scope(req).manage) {
        return manageOnly(
          res,
          "A dashboard key can't delete its agent. Delete it on the Agent dashboard.",
        );
      }
      try {
        const id = req.params.id;
        if ((await ownAgent(req, id)) == null) {
          return notFound(req, res, id);
        }
        const { status, body } = await callHandler(deps.builder.delete, asOwner(req, { id }));
        if (status !== 200) {
          return builderError(res, status, body);
        }
        await deps.removeAppKeyRef(scope(req).id, 'agentIds', id);
        return res.json({ id, object: 'agent', deleted: true });
      } catch (error) {
        logger.error('[appAgents] delete error:', error);
        return fail(res, 500, 'internal_error', 'Could not delete the agent');
      }
    },

    async uploadFile(req, res) {
      const agentId = (req.body as Row | undefined)?.agent_id;
      const agent = await ownAgent(req, agentId);
      if (agent == null) {
        return notFound(req, res, agentId);
      }
      const documents = agent.tool_resources?.[CONTEXT]?.file_ids?.length ?? 0;
      if (documents >= deps.documentLimit) {
        return fail(
          res,
          400,
          'too_many_documents',
          `This agent already has ${documents} documents, the most one agent can hold. Remove one first.`,
          { param: 'file' },
        );
      }
      if (req.file == null || req.file_id == null) {
        return fail(res, 400, 'missing_file', 'Send the document as multipart field "file"', {
          param: 'file',
        });
      }
      /** The form the builder's Documents section sends, which its upload checks read. */
      req.body = {
        agent_id: agentId,
        file_id: req.file_id,
        endpoint: 'agents',
        tool_resource: CONTEXT,
      };
      const { status, body } = await deps.processUpload(req, {
        agent_id: agentId,
        tool_resource: CONTEXT,
        endpoint: 'agents',
        file_id: req.file_id,
        temp_file_id: req.file_id,
      });
      if (status !== 200) {
        return builderError(res, status, body);
      }
      const file = body as FileRow;
      if (!scope(req).manage) {
        await deps.addAppKeyRef(scope(req).id, 'fileIds', file.file_id);
      }
      return res.status(201).json({ ...publicFile(file), agent_id: agentId });
    },

    async listFiles(req, res) {
      try {
        const agent = await ownAgent(req, req.params.id);
        if (agent == null) {
          return notFound(req, res, req.params.id);
        }
        const files = await keyDocuments(req, agent);
        return res.json({ object: 'list', data: files.map(publicFile) });
      } catch (error) {
        logger.error('[appAgents] list files error:', error);
        return fail(res, 500, 'internal_error', 'Could not list the documents');
      }
    },

    async deleteFile(req, res) {
      try {
        const fileId = req.params.file_id;
        if (scope(req).manage) {
          const [agentId] = scope(req).agentIds;
          const agent = await deps.getAgent({ id: agentId });
          if (!agent?.tool_resources?.[CONTEXT]?.file_ids?.includes(fileId)) {
            return fail(
              res,
              404,
              'file_not_found',
              `No document ${String(fileId)} is on this key's agent`,
            );
          }
          await deps.removeAgentFile({ agent_id: agentId, file_id: fileId });
          return res.json({ id: fileId, object: 'file', deleted: true });
        }
        if (typeof fileId !== 'string' || !scope(req).fileIds.includes(fileId)) {
          return fail(
            res,
            404,
            'file_not_found',
            `No document ${String(fileId)} was uploaded with this key`,
          );
        }
        const agents = await deps.getAgents({ id: { $in: scope(req).agentIds } });
        for (const agent of agents) {
          if (agent.tool_resources?.[CONTEXT]?.file_ids?.includes(fileId)) {
            await deps.removeAgentFile({ agent_id: agent.id, file_id: fileId });
          }
        }
        await deps.removeAppKeyRef(scope(req).id, 'fileIds', fileId);
        return res.json({ id: fileId, object: 'file', deleted: true });
      } catch (error) {
        logger.error('[appAgents] delete file error:', error);
        return fail(res, 500, 'internal_error', 'Could not remove the document');
      }
    },

    analytics: viaDashboard((d) => d.analytics, usageQuery, 'read the analytics'),
    topics: viaDashboard((d) => d.topics, usageQuery, 'read the topics'),
    listConversations: viaDashboard(
      (d) => d.listConversations,
      (req) => ({ userId: text(req.query.user_id), cursor: text(req.query.cursor) }),
      'list the conversations',
    ),
    getConversation: viaDashboard(
      (d) => d.getTranscript,
      () => ({}),
      'read the conversation',
    ),
    saveWebsite: viaDashboard(
      (d) => d.saveWebsite,
      () => ({}),
      'save the website',
      true,
    ),
  };
}

/**
 * The management routes take an app key or a dashboard management key alone, and run as its
 * owner, as the builder does for them. Any other key is refused rather than passed on: these
 * routes have no other auth. A management key reaches its agent only while its owner still
 * manages it, checked on every call because these routes skip the agent ACL middleware.
 */
export function createAppKeyAuth(deps: {
  validateAgentApiKey: (key: string) => Promise<{
    userId: unknown;
    keyId: unknown;
    name: string;
    kind?: 'app' | 'manage';
    agentId?: string;
    agentIds?: string[];
    fileIds?: string[];
  } | null>;
  findUser: (filter: { _id: unknown }) => Promise<IUser | null>;
  /** Missing means management keys are refused. */
  keyAgentAccess?: (owner: IUser, agentId: string) => Promise<KeyAgentAccess>;
}): (req: AppKeyRequest, res: Response, next: NextFunction) => Promise<Response | void> {
  return async (req, res, next) => {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      return fail(res, 401, 'missing_api_key', 'Send your app key as: Authorization: Bearer <key>');
    }
    try {
      const key = await deps.validateAgentApiKey(header.slice(7).trim());
      if (key == null) {
        return fail(res, 401, 'invalid_api_key', 'Invalid API key');
      }
      if (key.kind !== 'app' && key.kind !== 'manage') {
        return fail(
          res,
          401,
          'app_key_required',
          "This call needs an app key from GiesChat's API keys page, or a key made on the Agent dashboard",
        );
      }
      const owner = await deps.findUser({ _id: key.userId });
      if (owner == null) {
        return fail(res, 401, 'invalid_api_key', "This key's owner no longer exists");
      }
      owner.id = String(owner._id);
      if (key.kind === 'manage') {
        const access =
          key.agentId != null && deps.keyAgentAccess != null
            ? await deps.keyAgentAccess(owner, key.agentId)
            : null;
        if (access == null) {
          return fail(
            res,
            401,
            'invalid_api_key',
            "This key's agent is gone, or the person who made the key no longer manages it",
          );
        }
        req.user = owner as IUser & { id: string };
        req.appKey = {
          id: String(key.keyId),
          name: key.name,
          agentIds: [key.agentId as string],
          fileIds: [],
          manage: true,
          adminView: access === 'admin',
        };
        return next();
      }
      req.user = owner as IUser & { id: string };
      req.appKey = {
        id: String(key.keyId),
        name: key.name,
        agentIds: key.agentIds ?? [],
        fileIds: key.fileIds ?? [],
      };
      return next();
    } catch (error) {
      logger.error('[appKeyAuth] error authenticating app key', error);
      return fail(res, 500, 'internal_error', 'Internal server error during authentication');
    }
  };
}
