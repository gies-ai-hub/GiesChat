/**
 * App keys: an app's server creates, changes and deletes the agents its key made, and their
 * documents, with the key alone. Each call runs as the key's owner through the agent
 * builder's own handlers, so these agents are validated, versioned and indexed exactly as
 * builder agents are.
 *
 *   POST   /v1/agents              create an agent
 *   GET    /v1/agents              list the key's agents
 *   GET    /v1/agents/:id          one agent, with the documents this key uploaded
 *   PATCH  /v1/agents/:id          change an agent
 *   DELETE /v1/agents/:id          delete an agent
 *   POST   /v1/files               upload a document (multipart: file, agent_id)
 *   GET    /v1/agents/:id/files    the documents this key uploaded to an agent
 *   DELETE /v1/files/:file_id      remove a document this key uploaded
 */
const fs = require('fs').promises;
const express = require('express');
const rateLimit = require('express-rate-limit');
const { logger } = require('@librechat/data-schemas');
const { Permissions, PermissionTypes } = require('librechat-data-provider');
const {
  callHandler,
  limiterCache,
  createAppKeyAuth,
  generateCheckAccess,
  createAppAgentHandlers,
  preAuthTenantMiddleware,
  resolveUploadErrorMessage,
  restoreTenantContextFromReq,
} = require('@librechat/api');
const {
  createAgent: createAgentHandler,
  updateAgent: updateAgentHandler,
  deleteAgent: deleteAgentHandler,
} = require('~/server/controllers/agents/v1');
const { filterFile, processAgentFileUpload } = require('~/server/services/Files/process');
const { getModelsConfig } = require('~/server/controllers/ModelController');
const { createMulterInstance } = require('~/server/routes/files/multer');
const { configMiddleware } = require('~/server/middleware');
const db = require('~/models');

const WINDOW_MS = 60 * 1000;

/** Per key, apart from the chat limits: setup calls are rare, uploads rarer. */
const keyLimiter = (name, max) =>
  rateLimit({
    windowMs: WINDOW_MS,
    max,
    keyGenerator: (req) => req.appKey.id,
    store: limiterCache(name),
    handler: (req, res) => {
      res.setHeader('Retry-After', '60');
      res.status(429).json({
        error: {
          message: 'Too many requests for this key. Try again in 1 minute.',
          type: 'rate_limit_error',
          code: 'rate_limit_exceeded',
        },
      });
    },
  });

const manageLimiter = keyLimiter('app_key_manage_limiter', 60);
const uploadLimiter = keyLimiter('app_key_upload_limiter', 20);

const appKeyAuth = createAppKeyAuth({
  validateAgentApiKey: db.validateAgentApiKey,
  findUser: db.findUser,
});

/** The builder's own gate for making agents, on the key's owner. */
const checkAgentCreate = generateCheckAccess({
  permissionType: PermissionTypes.AGENTS,
  permissions: [Permissions.USE, Permissions.CREATE],
  getRoleByName: db.getRoleByName,
});

const handlers = createAppAgentHandlers({
  getAgent: db.getAgent,
  getAgents: db.getAgents,
  getFiles: db.getFiles,
  getModelsConfig,
  builder: { create: createAgentHandler, update: updateAgentHandler, delete: deleteAgentHandler },
  /** The builder's Documents upload: the same type and size checks, then text and RAG indexing. */
  processUpload: async (req, metadata) => {
    try {
      filterFile({ req });
      return await callHandler((r, res) => processAgentFileUpload({ req: r, res, metadata }), req);
    } catch (error) {
      logger.error('[appKeys] upload error:', error);
      return { status: 400, body: { message: resolveUploadErrorMessage(error) } };
    }
  },
  removeAgentFile: ({ agent_id, file_id }) =>
    db.removeAgentResourceFiles({ agent_id, files: [{ tool_resource: 'context', file_id }] }),
  addAppKeyRef: db.addAppKeyRef,
  removeAppKeyRef: db.removeAppKeyRef,
  /** The dashboard builder's limit (`DASHBOARD_DOCUMENT_LIMIT` in client Admin/Dashboard.tsx). */
  documentLimit: 100,
});

const guard = [preAuthTenantMiddleware, appKeyAuth, configMiddleware, manageLimiter];

const uploadReady = createMulterInstance();
/** Multer needs `req.config` and `req.user`, so it runs after the guard. */
const upload = (req, res, next) =>
  uploadReady.then((multer) => multer.single('file')(req, res, next)).catch(next);

/** The temp copy multer wrote is removed whatever happened. */
const cleanUp = (handler) => async (req, res) => {
  try {
    await handler(req, res);
  } finally {
    if (req.file?.path) {
      await fs.unlink(req.file.path).catch(() => undefined);
    }
  }
};

const router = express.Router();

router.post('/agents', ...guard, checkAgentCreate, handlers.createAgent);
router.get('/agents', ...guard, handlers.listAgents);
router.get('/agents/:id', ...guard, handlers.getAgent);
router.patch('/agents/:id', ...guard, handlers.updateAgent);
router.delete('/agents/:id', ...guard, handlers.deleteAgent);
router.get('/agents/:id/files', ...guard, handlers.listFiles);
router.post(
  '/files',
  ...guard,
  uploadLimiter,
  upload,
  restoreTenantContextFromReq,
  cleanUp(handlers.uploadFile),
);
router.delete('/files/:file_id', ...guard, handlers.deleteFile);

module.exports = router;
