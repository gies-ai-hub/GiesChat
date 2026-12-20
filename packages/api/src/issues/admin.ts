import mongoose from 'mongoose';
import { createModels } from '@librechat/data-schemas';
import type { IIssueReport, IReplayRun } from '@librechat/data-schemas';
import type {
  TReplayAvailability,
  TIssueReportDetail,
  TIssueReportSummary,
  TReplayRunSummary,
} from 'librechat-data-provider';

type LeanReport = Pick<
  IIssueReport,
  | 'reportId'
  | 'description'
  | 'route'
  | 'steps'
  | 'userAgent'
  | 'diagnosis'
  | 'confidence'
  | 'githubIssueUrl'
> & { createdAt?: Date };

/** Report fields an admin may see: never the reporter's id or the server log lines. */
const REPORT_FIELDS =
  'reportId description route steps userAgent diagnosis confidence githubIssueUrl createdAt';

const isFailedCall = (step: { kind: string; status?: number }) =>
  step.kind === 'api' && (step.status === 0 || (step.status ?? 0) >= 400);

const summarize = (
  report: LeanReport,
  lastRunStatus?: IReplayRun['status'],
): TIssueReportSummary => ({
  reportId: report.reportId,
  description: report.description,
  route: report.route,
  createdAt: (report.createdAt ?? new Date(0)).toISOString(),
  stepCount: report.steps?.length ?? 0,
  failedCalls: report.steps?.filter(isFailedCall).length ?? 0,
  lastRunStatus,
});

const toRunSummary = (run: IReplayRun): TReplayRunSummary => ({
  runId: run._id.toString(),
  status: run.status,
  costUsd: run.usage?.costUsd ?? 0,
  startedAt: run.startedAt.toISOString(),
  finishedAt: run.finishedAt?.toISOString(),
});

/** Newest reports first, each with its newest rerun's status. */
export async function listIssueReports(limit = 50): Promise<TIssueReportSummary[]> {
  const { IssueReport, ReplayRun } = createModels(mongoose);
  const reports = await IssueReport.find({}, REPORT_FIELDS)
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean<LeanReport[]>();
  const ids = reports.map((report) => report.reportId);
  const latest = await ReplayRun.aggregate<{ _id: string; status: IReplayRun['status'] }>([
    { $match: { reportId: { $in: ids } } },
    { $sort: { createdAt: -1 } },
    { $group: { _id: '$reportId', status: { $first: '$status' } } },
  ]);
  const statusOf = new Map(latest.map((row) => [row._id, row.status]));
  return reports.map((report) => summarize(report, statusOf.get(report.reportId)));
}

/** One report with its steps and up to 20 reruns, newest first; null when unknown. */
export async function getIssueReport(
  reportId: string,
  replay: TReplayAvailability,
): Promise<TIssueReportDetail | null> {
  const { IssueReport, ReplayRun } = createModels(mongoose);
  const report = await IssueReport.findOne({ reportId }, REPORT_FIELDS).lean<LeanReport>();
  if (!report) {
    return null;
  }
  const runs = await ReplayRun.find({ reportId }, 'status usage startedAt finishedAt')
    .sort({ createdAt: -1 })
    .limit(20)
    .lean<IReplayRun[]>();
  return {
    ...summarize(report, runs[0]?.status),
    userAgent: report.userAgent,
    diagnosis: report.diagnosis,
    confidence: report.confidence,
    githubIssueUrl: report.githubIssueUrl,
    steps: report.steps ?? [],
    runs: runs.map(toRunSummary),
    replay,
  };
}
