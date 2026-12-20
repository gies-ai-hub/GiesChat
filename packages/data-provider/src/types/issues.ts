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
};

export type TSubmitIssueResponse = {
  reportId: string;
  diagnosis: string;
  confidence: 'low' | 'medium' | 'high';
  evidenceCount: number;
};
