import type { Document, Types } from 'mongoose';
import type { TReportStep } from 'librechat-data-provider';

export type IssueEvidence = {
  timestamp: string;
  level: string;
  message: string;
  requestId?: string;
};

export type IssueReport = {
  reportId: string;
  userId: Types.ObjectId;
  tenantId?: string;
  description: string;
  route?: string;
  userAgent?: string;
  occurredAt: Date;
  evidence: IssueEvidence[];
  steps?: TReportStep[];
  diagnosis: string;
  confidence: 'low' | 'medium' | 'high';
  githubIssueNumber?: number;
  githubIssueUrl?: string;
  summary?: string;
  /** The reporter ticked "Email me when this is fixed" */
  notify?: boolean;
  /** When the GitHub issue was first closed as completed */
  fixedAt?: Date;
};

export type IIssueReport = IssueReport &
  Document & { _id: Types.ObjectId; createdAt?: Date; updatedAt?: Date };
