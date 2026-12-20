const express = require('express');
const rateLimit = require('express-rate-limit');
const { logger } = require('@librechat/data-schemas');
const {
  canSubmitIssue,
  submitIssue,
  parseSteps,
  limiterCache,
  removePorts,
  denyReplayBot,
  canEmailReporter,
} = require('@librechat/api');
const { sendReportEmail } = require('~/server/services/IssueEmails');
const requireJwtAuth = require('~/server/middleware/requireJwtAuth');

/**
 * An anonymous embed visitor can mint a fresh guest per visit, so the per-user limit
 * below does not bound them; this caps their reports per network instead.
 */
const guestReportLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  keyGenerator: removePorts,
  store: limiterCache('embed_issue_limiter'),
  skip: (req) => req.user?.embedAgentId == null,
  handler: (req, res) => res.status(429).json({ error: 'rate_limited' }),
});

const router = express.Router();
router.use(requireJwtAuth);

router.post('/', denyReplayBot, guestReportLimiter, async (req, res) => {
  const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
  if (description.length < 10 || description.length > 2000) {
    return res.status(400).json({ error: 'invalid_description' });
  }
  if (!canSubmitIssue(req.user.id)) {
    return res.status(429).json({ error: 'rate_limited' });
  }
  try {
    const occurredAt = req.body?.occurredAt ? new Date(req.body.occurredAt) : new Date();
    const notify = req.body?.notify === true && canEmailReporter(req.user);
    const result = await submitIssue({
      userId: req.user.id,
      tenantId: req.user.tenantId,
      description,
      route: typeof req.body?.route === 'string' ? req.body.route.slice(0, 500) : undefined,
      userAgent:
        typeof req.body?.userAgent === 'string' ? req.body.userAgent.slice(0, 500) : undefined,
      occurredAt: Number.isNaN(occurredAt.getTime()) ? new Date() : occurredAt,
      embed: req.body?.embed === true || req.user.embedAgentId != null,
      steps: parseSteps(req.body?.steps),
      notify,
    });
    logger.warn('[issues] User submitted an issue report', { reportId: result.reportId });
    res.status(201).json(result);
    if (notify) {
      sendReportEmail('received', {
        user: req.user,
        reportId: result.reportId,
        description,
        filedAt: new Date(),
      }).catch((error) =>
        logger.error(`[issues] Could not email ${result.reportId} as received`, error),
      );
    }
    return;
  } catch (error) {
    logger.error('[issues] Failed to submit issue report', error);
    return res.status(500).json({ error: 'internal_error' });
  }
});

module.exports = router;
