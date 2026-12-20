const { logger } = require('@librechat/data-schemas');
const { checkEmailConfig } = require('@librechat/api');
const sendEmail = require('~/server/utils/sendEmail');

const ZONE = 'America/Chicago';
const dayFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONE,
  month: 'long',
  day: 'numeric',
  year: 'numeric',
});
const timeFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONE,
  hour: 'numeric',
  minute: '2-digit',
});

const firstName = (name) => (name ?? '').trim().split(/\s+/)[0] ?? '';

/**
 * Emails a reporter who opted in: 'received' right after the report, 'fixed' when its
 * GitHub issue is closed as completed. Callers check canEmailReporter first.
 * @param {'received' | 'fixed'} kind
 * @param {{ user: { email: string, name?: string }, reportId: string, description: string, filedAt: Date }} params
 */
const sendReportEmail = async (kind, { user, reportId, description, filedAt }) => {
  if (!checkEmailConfig()) {
    logger.warn(`[IssueEmails] No email provider configured; ${reportId} was not emailed`);
    return;
  }
  const appName = process.env.APP_TITLE || 'GiesChat';
  const fixed = kind === 'fixed';
  const subject = fixed
    ? `Fixed: your ${appName} report (${reportId})`
    : `We got your ${appName} report (${reportId})`;
  const filedDay = dayFormat.format(filedAt);
  await sendEmail({
    email: user.email,
    subject,
    payload: {
      appName,
      subject,
      fixed,
      name: user.name || user.email,
      firstName: firstName(user.name),
      reportId,
      description,
      filedDay,
      filedAt: `${filedDay}, ${timeFormat.format(filedAt)} Central`,
      appUrl: process.env.DOMAIN_CLIENT,
      preheader: fixed
        ? `The problem you reported on ${filedDay} has been fixed.`
        : `Ticket ${reportId} was created. We'll email you when it's fixed.`,
    },
    template: 'reportUpdate.handlebars',
  });
};

module.exports = { sendReportEmail };
