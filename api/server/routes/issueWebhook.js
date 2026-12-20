const express = require('express');
const { canEmailReporter, markReportFixed, createGithubWebhookHandler } = require('@librechat/api');
const { sendReportEmail } = require('~/server/services/IssueEmails');
const { findUser } = require('~/models');

const router = express.Router();

/** GitHub signs the raw body, so this router is mounted before express.json and parses its own. */
router.post(
  '/',
  express.raw({ type: 'application/json', limit: '2mb' }),
  createGithubWebhookHandler({
    markFixed: markReportFixed,
    notifyFixed: async (report) => {
      const user = await findUser({ _id: report.userId }, 'email name provider embedAgentId');
      if (!user || !canEmailReporter(user)) {
        return;
      }
      await sendReportEmail('fixed', {
        user,
        reportId: report.reportId,
        description: report.description,
        filedAt: report.createdAt ?? new Date(),
      });
    },
  }),
);

module.exports = router;
