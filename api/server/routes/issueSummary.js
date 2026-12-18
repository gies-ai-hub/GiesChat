const crypto = require('crypto');
const express = require('express');
const { logger } = require('@librechat/data-schemas');
const { getReportSummary, topicsModelFromConfig } = require('@librechat/api');
const { getAppConfig } = require('~/server/services/Config');

const REPORT_ID = /^ISS-[A-Z0-9_-]{10}$/;
const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest();

const router = express.Router();

/** Rex calls this with a shared key instead of a GiesChat login; it is mounted before the JWT-guarded issues router. */
router.get('/:reportId/summary', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const key = process.env.REX_REPORT_KEY;
  if (!key || !REPORT_ID.test(req.params.reportId)) {
    return res.status(404).json({ error: 'not_found' });
  }
  if (!crypto.timingSafeEqual(sha256(req.get('x-rex-key') ?? ''), sha256(key))) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  try {
    const result = await getReportSummary(req.params.reportId, {
      resolveModel: async () => topicsModelFromConfig(await getAppConfig()),
    });
    return result ? res.json(result) : res.status(404).json({ error: 'not_found' });
  } catch (error) {
    logger.error(`[issueSummary] ${error.message}`);
    return res.status(500).json({ error: 'internal' });
  }
});

module.exports = router;
