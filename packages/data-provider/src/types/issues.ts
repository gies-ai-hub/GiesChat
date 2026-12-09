export type TSubmitIssueRequest = {
  description: string;
  route?: string;
  userAgent?: string;
  occurredAt?: string;
  /** Sent from an embedded agent link */
  embed?: boolean;
};

export type TSubmitIssueResponse = {
  reportId: string;
  diagnosis: string;
  confidence: 'low' | 'medium' | 'high';
  evidenceCount: number;
};
