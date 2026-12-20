import type { Document, Types } from 'mongoose';

export type ReplayStatus = 'running' | 'reproduced' | 'not_reproduced' | 'stopped' | 'failed';
export type ReplayStepResult = 'done' | 'failed_again' | 'passed_now' | 'not_reached';

export type ReplayRun = {
  reportId: string;
  startedBy: Types.ObjectId;
  status: ReplayStatus;
  actions: { at: Date; text: string }[];
  steps: { index: number; result: ReplayStepResult; note: string }[];
  screenshot?: string;
  verdict?: { reproduced: boolean; summary: string; evidence: string };
  error?: string;
  usage: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    costUsd: number;
  };
  startedAt: Date;
  finishedAt?: Date;
};

export type IReplayRun = ReplayRun &
  Document & { _id: Types.ObjectId; createdAt?: Date; updatedAt?: Date };
