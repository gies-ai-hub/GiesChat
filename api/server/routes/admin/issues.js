const express = require('express');
const { listIssueReports, getIssueReport } = require('@librechat/api');
const { SystemCapabilities, logger } = require('@librechat/data-schemas');
const { requireCapability } = require('~/server/middleware/roles/capabilities');
const { requireJwtAuth } = require('~/server/middleware');

const router = express.Router();
const REPORT_ID = /^ISS-[A-Z0-9_]{4,20}$/i;

router.use(requireJwtAuth, requireCapability(SystemCapabilities.ACCESS_ADMIN));

router.get('/', async (req, res) => {
  try {
    res.json({ reports: await listIssueReports() });
  } catch (error) {
    logger.error('[admin/issues] list failed', error);
    res.status(500).json({ message: 'Could not load bug reports' });
  }
});

router.get('/:reportId', async (req, res) => {
  const { reportId } = req.params;
  if (!REPORT_ID.test(reportId)) {
    return res.status(400).json({ message: 'Invalid report id' });
  }
  try {
    // ponytail: replaced by the replay service's availability in the replay routes task
    const report = await getIssueReport(reportId, { available: false });
    if (!report) {
      return res.status(404).json({ message: 'Report not found' });
    }
    res.json(report);
  } catch (error) {
    logger.error('[admin/issues] read failed', error);
    res.status(500).json({ message: 'Could not load the bug report' });
  }
});

module.exports = router;
