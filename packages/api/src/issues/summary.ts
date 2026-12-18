import mongoose from 'mongoose';
import { z } from 'zod';
import { createModels, escapeRegExp, logger } from '@librechat/data-schemas';
import { askJsonModel } from '~/admin/topics';
import type { TopicsModel } from '~/admin/topics';

export type FiledBy = {
  kind: 'student' | 'instructor' | 'staff' | 'guest';
  netid?: string;
  browser: string;
};

export type ReportSummary = {
  reportId: string;
  summary: string | null;
  filedBy: FiledBy;
  route?: string;
  createdAt: string;
};

type SummaryDeps = {
  resolveModel: () => Promise<TopicsModel | null>;
  ask?: typeof askJsonModel;
  timeoutMs?: number;
};

const SYSTEM_PROMPT =
  'In at most 2 sentences, in plain words, say what the user tried and what went wrong. ' +
  'Never name or identify a person. Return only JSON {"summary": string}.';
const answerSchema = z.object({ summary: z.string().trim().min(1).max(400) });
const CONVERSATION_ROUTE = /^\/c\/([0-9a-f-]{36})$/;
const RECENT_MESSAGES = 10;
const DEFAULT_TIMEOUT_MS = 8000;
const MAX_LINE = 500;
const MAX_DESCRIPTION = 2000;

/** One line, whitespace collapsed, cut to 500 characters, so one huge log or message cannot flood the prompt. */
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, MAX_LINE);

const BROWSERS: [RegExp, string][] = [
  [/Edg\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/Firefox\/|FxiOS/, 'Firefox'],
  [/Chrome\/|CriOS/, 'Chrome'],
  [/Safari\//, 'Safari'],
];
const SYSTEMS: [RegExp, string][] = [
  [/Windows/, 'Windows'],
  [/iPhone|iPad|iPod/, 'iOS'],
  [/Android/, 'Android'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/Linux|X11/, 'Linux'],
];

/** First match wins: Edge and Opera also say Chrome, Chrome also says Safari; iPhone says "Mac OS X", Android says "Linux". */
export function parseBrowser(userAgent?: string): string {
  const browser = BROWSERS.find(([pattern]) => userAgent && pattern.test(userAgent))?.[1];
  if (!userAgent || !browser) {
    return 'Unknown browser';
  }
  const os = SYSTEMS.find(([pattern]) => pattern.test(userAgent))?.[1];
  return os ? `${browser} on ${os}` : browser;
}

export function filedByFor(
  user: { provider: string; role?: string; email?: string },
  isInstructor: boolean,
  userAgent?: string,
): FiledBy {
  const browser = parseBrowser(userAgent);
  if (user.provider === 'guest') {
    return { kind: 'guest', browser };
  }
  const email = user.email?.toLowerCase();
  const netid =
    user.provider === 'openid' && email?.endsWith('@illinois.edu')
      ? email.split('@')[0]
      : undefined;
  let kind: FiledBy['kind'] = 'student';
  if (user.role === 'ADMIN') {
    kind = 'staff';
  } else if (isInstructor) {
    kind = 'instructor';
  }
  return netid ? { kind, netid, browser } : { kind, browser };
}

type Identity = { email?: string; netid?: string; name?: string; guest: boolean };

/**
 * Replaces the user's email, full name, name parts (3+ letters, case-sensitive so "will" survives
 * for a user named Will) and netid with "the user". Email, full name, name parts, then netid, on word
 * boundaries. A one-word full name is case-sensitive like a name part; only a multi-part name is not.
 */
function scrub(text: string, { email, netid, name, guest }: Identity): string {
  const fullName = guest ? undefined : name?.trim();
  const parts = fullName ? fullName.split(/[\s,.-]+/).filter((part) => part.length >= 3) : [];
  const terms: [string, string][] = [
    ...(email ? [[email, 'i'] as [string, string]] : []),
    ...(fullName ? [[fullName, /\s/.test(fullName) ? 'i' : ''] as [string, string]] : []),
    ...parts.map((part): [string, string] => [part, '']),
    ...(netid ? [[netid, 'i'] as [string, string]] : []),
  ];
  return terms.reduce(
    (out, [term, flags]) =>
      out.replace(
        new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(term)}(?![\\p{L}\\p{N}_])`, `gu${flags}`),
        'the user',
      ),
    text,
  );
}

type MessageDoc = {
  text?: string;
  content?: { type?: string; text?: string }[];
  isCreatedByUser?: boolean;
};

const messageText = (message: MessageDoc): string =>
  message.text ||
  (message.content ?? [])
    .filter((part) => part.type === 'text' && part.text)
    .map((part) => part.text)
    .join(' ');

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`summary model timed out after ${ms}ms`)), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Short AI summary of a stored report plus who filed it. The summary is generated once and
 * stored; a failed or slow model call returns `summary: null` and stores nothing.
 */
export async function getReportSummary(
  reportId: string,
  deps: SummaryDeps,
): Promise<ReportSummary | null> {
  const { IssueReport, User, Message, Agent } = createModels(mongoose);
  const report = await IssueReport.findOne({ reportId }).lean();
  if (!report) {
    return null;
  }
  const user = await User.findById(report.userId).lean();
  const isInstructor = user
    ? !!(await Agent.exists({
        createdVia: 'dashboard',
        $or: [{ author: report.userId }, { coOwners: report.userId }],
      }))
    : false;
  const filedBy: FiledBy = user
    ? filedByFor(user, isInstructor, report.userAgent)
    : { kind: 'student', browser: parseBrowser(report.userAgent) };

  const identity: Identity = {
    email: user?.email,
    netid: filedBy.netid,
    name: user?.name,
    guest: user?.provider === 'guest',
  };

  const result: ReportSummary = {
    reportId,
    summary: report.summary ?? null,
    filedBy,
    route: report.route,
    createdAt: new Date(report.createdAt ?? report.occurredAt).toISOString(),
  };
  if (result.summary) {
    return result;
  }

  try {
    const llm = await deps.resolveModel();
    if (!llm) {
      return result;
    }
    const conversationId = report.route?.match(CONVERSATION_ROUTE)?.[1];
    const recent = conversationId
      ? ((
          await Message.find({ conversationId, user: String(report.userId) })
            .sort({ createdAt: -1 })
            .limit(RECENT_MESSAGES)
            .lean()
        ).reverse() as MessageDoc[])
      : [];
    const lines = [
      `Description: ${String(report.description).slice(0, MAX_DESCRIPTION)}`,
      report.route ? `Route: ${report.route}` : '',
      `Auto-diagnosis: ${report.diagnosis}`,
      ...(report.evidence.length
        ? ['Evidence:', ...report.evidence.map((item) => oneLine(item.message))]
        : []),
      ...(recent.length
        ? [
            'Last messages:',
            ...recent.map(
              (m) => `${m.isCreatedByUser ? 'User' : 'Assistant'}: ${oneLine(messageText(m))}`,
            ),
          ]
        : []),
    ].filter(Boolean);

    const ask = deps.ask ?? askJsonModel;
    const raw = await withTimeout(
      ask(llm, SYSTEM_PROMPT, scrub(lines.join('\n'), identity)),
      deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
    const summary = scrub(answerSchema.parse(raw).summary, identity);
    await IssueReport.updateOne({ reportId, summary: { $exists: false } }, { $set: { summary } });
    result.summary = summary;
  } catch (error) {
    logger.warn(`[issues] Could not summarize ${reportId}`, error);
  }
  return result;
}
