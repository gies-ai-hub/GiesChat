const express = require('express');
const {
  createReplayService,
  ReplayError,
  deleteAllSharedLinksWithCleanup,
} = require('@librechat/api');
const { SystemCapabilities, logger } = require('@librechat/data-schemas');
const { requireCapability } = require('~/server/middleware/roles/capabilities');
const { requireJwtAuth } = require('~/server/middleware');
const db = require('~/models');

const router = express.Router();
const RUN_ID = /^[a-f0-9]{24}$/i;
const REPORT_ID = /^ISS-[A-Z0-9_]{4,20}$/i;

/** One per process: it holds the "one run at a time" lock and the running browser. */
const replays = createReplayService({
  findUser: db.findUser,
  createUser: db.createUser,
  createSession: db.createSession,
  deleteConvos: db.deleteConvos,
  deleteUserAgents: db.deleteUserAgents,
  deleteAllUserSessions: db.deleteAllUserSessions,
  deleteAllUserMemories: db.deleteAllUserMemories,
  deleteUserPrompts: db.deleteUserPrompts,
  deletePresets: db.deletePresets,
  deleteSharedLinks: deleteAllSharedLinksWithCleanup,
});

router.use(requireJwtAuth, requireCapability(SystemCapabilities.ACCESS_ADMIN));

router.post('/', async (req, res) => {
  const reportId = req.body?.reportId;
  if (typeof reportId !== 'string' || !REPORT_ID.test(reportId)) {
    return res.status(400).json({ message: 'Send the report id to rerun.' });
  }
  try {
    res.status(202).json(await replays.start(reportId, req.user.id));
  } catch (error) {
    if (error instanceof ReplayError) {
      return res.status(error.status).json({ message: error.message, code: error.code });
    }
    logger.error('[admin/replays] start failed', error);
    res.status(500).json({ message: 'Could not start the rerun' });
  }
});

router.get('/:runId', async (req, res) => {
  if (!RUN_ID.test(req.params.runId)) {
    return res.status(400).json({ message: 'Invalid run id' });
  }
  try {
    const run = await replays.get(req.params.runId);
    if (!run) {
      return res.status(404).json({ message: 'Run not found' });
    }
    res.json(run);
  } catch (error) {
    logger.error('[admin/replays] read failed', error);
    res.status(500).json({ message: 'Could not load the rerun' });
  }
});

router.post('/:runId/stop', async (req, res) => {
  if (!RUN_ID.test(req.params.runId)) {
    return res.status(400).json({ message: 'Invalid run id' });
  }
  try {
    res.json({ stopped: await replays.stop(req.params.runId) });
  } catch (error) {
    logger.error('[admin/replays] stop failed', error);
    res.status(500).json({ message: 'Could not stop the rerun' });
  }
});

module.exports = router;
module.exports.replays = replays;
