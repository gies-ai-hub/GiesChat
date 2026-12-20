import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createModels } from '@librechat/data-schemas';
import type { TReportStep } from 'librechat-data-provider';
import { getIssueReport, listIssueReports } from './admin';

jest.mock('@librechat/data-schemas', () => ({
  ...jest.requireActual('@librechat/data-schemas'),
  logger: { error: jest.fn(), warn: jest.fn(), debug: jest.fn(), info: jest.fn() },
}));

let mongoServer: MongoMemoryServer;
const reporter = new Types.ObjectId();
const admin = new Types.ObjectId();
const at = '2026-12-20T14:02:11.000Z';

const steps: TReportStep[] = [
  { at, kind: 'api', method: 'GET', path: '/api/agents/agent_7f3', status: 200, ms: 84 },
  { at, kind: 'api', method: 'PATCH', path: '/api/agents/agent_7f3', status: 500, ms: 2100 },
  { at, kind: 'api', method: 'GET', path: '/api/convos', status: 0, ms: 10 },
  { at, kind: 'click', role: 'button', name: 'Save' },
];

const makeReport = (reportId: string, createdAt: Date, withSteps: boolean) => ({
  reportId,
  userId: reporter,
  description: `Report ${reportId}`,
  route: '/agents',
  userAgent: 'Chrome on macOS',
  occurredAt: createdAt,
  evidence: [{ timestamp: at, level: 'error', message: 'secret server log line' }],
  steps: withSteps ? steps : undefined,
  diagnosis: 'Agent update failed validation.',
  confidence: 'high',
  createdAt,
});

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  const { IssueReport, ReplayRun } = createModels(mongoose);
  await IssueReport.create(makeReport('ISS-OLDER_0001', new Date('2026-12-19T10:00:00Z'), false));
  await IssueReport.create(makeReport('ISS-NEWER_0002', new Date('2026-12-20T14:03:00Z'), true));
  await ReplayRun.create({
    reportId: 'ISS-NEWER_0002',
    startedBy: admin,
    status: 'reproduced',
    startedAt: new Date('2026-12-20T14:30:00Z'),
    createdAt: new Date('2026-12-20T14:30:00Z'),
  });
  await ReplayRun.create({
    reportId: 'ISS-NEWER_0002',
    startedBy: admin,
    status: 'not_reproduced',
    startedAt: new Date('2026-12-21T09:12:00Z'),
    createdAt: new Date('2026-12-21T09:12:00Z'),
  });
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('admin bug report reads', () => {
  it('lists reports newest first with step and failed-call counts', async () => {
    const reports = await listIssueReports();
    expect(reports.map((r) => r.reportId)).toEqual(['ISS-NEWER_0002', 'ISS-OLDER_0001']);
    expect(reports[0].stepCount).toBe(4);
    expect(reports[0].failedCalls).toBe(2);
    expect(reports[1].stepCount).toBe(0);
  });

  it("never returns the reporter's identity or server evidence", async () => {
    const list = JSON.stringify(await listIssueReports());
    const detail = JSON.stringify(await getIssueReport('ISS-NEWER_0002', { available: true }));
    for (const text of [list, detail]) {
      expect(text).not.toContain(reporter.toString());
      expect(text).not.toContain('secret server log line');
      expect(text).not.toContain(admin.toString());
    }
  });

  it('includes the newest run status and run history', async () => {
    const { ReplayRun } = createModels(mongoose);
    const newest = await ReplayRun.findOne({ status: 'not_reproduced' }).lean();
    const [listed] = await listIssueReports();
    expect(listed.lastRunStatus).toBe('not_reproduced');
    const detail = await getIssueReport('ISS-NEWER_0002', { available: true });
    expect(detail?.runs).toHaveLength(2);
    expect(detail?.runs[0].runId).toBe(newest?._id.toString());
    expect(detail?.replay).toEqual({ available: true });
    expect(detail?.steps).toHaveLength(4);
  });

  it('returns null for an unknown report', async () => {
    expect(await getIssueReport('ISS-NOPE_0000', { available: true })).toBeNull();
  });
});
