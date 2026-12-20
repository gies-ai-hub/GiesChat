import crypto from 'crypto';
import mongoose from 'mongoose';
import { createModels, logger } from '@librechat/data-schemas';
import type { Request, Response } from 'express';
import type { IIssueReport } from '@librechat/data-schemas';

export type Reporter = { email?: string; provider?: string; embedAgentId?: unknown };

export type FixedReport = Pick<IIssueReport, 'reportId' | 'description' | 'notify'> & {
  userId: unknown;
  createdAt?: Date;
};

type GithubIssuesPayload = {
  action?: string;
  issue?: { number?: number; state_reason?: string | null };
  repository?: { full_name?: string };
};

const NO_MAIL = /(@gieschat\.local|\.invalid)$/i;

/** Only a real account can get report emails: never guests, embed guests or the Replay Bot. */
export const canEmailReporter = (user: Reporter): boolean =>
  !!user.email &&
  user.provider !== 'guest' &&
  user.embedAgentId == null &&
  !NO_MAIL.test(user.email);

export function verifyGithubSignature(
  raw: Buffer,
  header: string | undefined,
  secret: string,
): boolean {
  const expected = `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
  if (!header || header.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(header), Buffer.from(expected));
}

/** The issue number when this event is one of our issues closed as completed, else null. */
export function fixedIssueNumber(
  event: string | undefined,
  payload: GithubIssuesPayload,
  repo: string,
): number | null {
  const number = payload.issue?.number;
  const ours = payload.repository?.full_name?.toLowerCase() === repo.toLowerCase();
  if (
    event !== 'issues' ||
    payload.action !== 'closed' ||
    payload.issue?.state_reason !== 'completed' ||
    !ours ||
    !Number.isInteger(number)
  ) {
    return null;
  }
  return number as number;
}

/** Sets fixedAt only the first time, so a reopen and second close never emails again. */
export async function markReportFixed(issueNumber: number): Promise<FixedReport | null> {
  const { IssueReport } = createModels(mongoose);
  return IssueReport.findOneAndUpdate(
    { githubIssueNumber: issueNumber, fixedAt: { $exists: false } },
    { $set: { fixedAt: new Date() } },
    { new: true, projection: { reportId: 1, userId: 1, description: 1, notify: 1, createdAt: 1 } },
  ).lean<FixedReport>();
}

export type GithubWebhookDeps = {
  /** Defaults to GITHUB_WEBHOOK_SECRET; without one the webhook answers 404. */
  secret?: string;
  /** Defaults to GITHUB_ISSUES_REPO. */
  repo?: string;
  markFixed: (issueNumber: number) => Promise<FixedReport | null>;
  notifyFixed: (report: FixedReport) => Promise<void>;
};

/** GitHub calls this when an issue changes; mount it with a raw body parser. */
export function createGithubWebhookHandler(deps: GithubWebhookDeps) {
  return async (req: Request, res: Response): Promise<void> => {
    const secret = deps.secret ?? process.env.GITHUB_WEBHOOK_SECRET ?? '';
    const repo = deps.repo ?? process.env.GITHUB_ISSUES_REPO?.trim() ?? '';
    if (!secret || !repo) {
      res.status(404).end();
      return;
    }
    const raw: unknown = req.body;
    if (
      !Buffer.isBuffer(raw) ||
      !verifyGithubSignature(raw, req.get('x-hub-signature-256'), secret)
    ) {
      res.status(401).json({ error: 'bad_signature' });
      return;
    }
    let payload: GithubIssuesPayload;
    try {
      payload = JSON.parse(raw.toString('utf8')) as GithubIssuesPayload;
    } catch {
      res.status(400).json({ error: 'bad_json' });
      return;
    }
    const issueNumber = fixedIssueNumber(req.get('x-github-event'), payload, repo);
    if (issueNumber == null) {
      res.json({ ok: true });
      return;
    }
    const report = await deps.markFixed(issueNumber);
    res.json({ ok: true });
    if (report?.notify) {
      await deps
        .notifyFixed(report)
        .catch((error) =>
          logger.error(`[issues] Could not email ${report.reportId} as fixed`, error),
        );
    }
  };
}
