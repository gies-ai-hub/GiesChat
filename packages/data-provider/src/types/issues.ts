export type TApiCall = { method: string; path: string; status: number; ms: number };

/** One action in a bug report's step log. Never holds typed text. */
export type TReportStep =
  | { at: string; kind: 'page'; path: string }
  | { at: string; kind: 'click'; role: string; name: string }
  | ({ at: string; kind: 'api' } & TApiCall)
  | { at: string; kind: 'error'; message: string };

export type TSubmitIssueRequest = {
  description: string;
  route?: string;
  userAgent?: string;
  occurredAt?: string;
  /** Sent from an embedded agent link */
  embed?: boolean;
  /** The reporter's last actions in that tab, oldest first */
  steps?: TReportStep[];
  /** Email the reporter now and when it's fixed (opt-in) */
  notify?: boolean;
};

export type TSubmitIssueResponse = {
  reportId: string;
  diagnosis: string;
  confidence: 'low' | 'medium' | 'high';
  evidenceCount: number;
};

export type TReplayStatus = 'running' | 'reproduced' | 'not_reproduced' | 'stopped' | 'failed';

export type TReplayStepResult = 'done' | 'failed_again' | 'passed_now' | 'not_reached';

/** One rerun of a bug report by Claude, as the admin live view polls it. */
export type TReplayRun = {
  runId: string;
  reportId: string;
  status: TReplayStatus;
  actions: { at: string; text: string }[];
  steps: { index: number; result: TReplayStepResult; note: string }[];
  /** Latest frame of the replay browser, JPEG base64. */
  screenshot?: string;
  verdict?: { reproduced: boolean; summary: string; evidence: string };
  error?: string;
  costUsd: number;
  startedAt: string;
  finishedAt?: string;
};

export type TReplayRunSummary = Pick<
  TReplayRun,
  'runId' | 'status' | 'costUsd' | 'startedAt' | 'finishedAt'
>;

export type TReplayAvailability = { available: boolean; reason?: 'no_api_key' | 'guest_login' };

export type TIssueReportSummary = {
  reportId: string;
  description: string;
  route?: string;
  createdAt: string;
  stepCount: number;
  failedCalls: number;
  lastRunStatus?: TReplayStatus;
};

export type TIssueReportsResponse = { reports: TIssueReportSummary[] };

export type TIssueReportDetail = TIssueReportSummary & {
  userAgent?: string;
  diagnosis: string;
  confidence: 'low' | 'medium' | 'high';
  githubIssueUrl?: string;
  steps: TReportStep[];
  runs: TReplayRunSummary[];
  replay: TReplayAvailability;
};
