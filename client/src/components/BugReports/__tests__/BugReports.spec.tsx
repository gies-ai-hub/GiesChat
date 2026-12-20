import { render, screen, fireEvent } from '@testing-library/react';
import { SystemRoles } from 'librechat-data-provider';
import type { TIssueReportDetail, TReplayRun } from 'librechat-data-provider';
import BugReportsPanel from '../BugReportsPanel';
import BugReportPage from '../BugReportPage';

const mockNavigate = jest.fn();
const mockStart = jest.fn();
const mockStop = jest.fn();
const mockUser = jest.fn();
const mockReport = jest.fn();
const mockRun = jest.fn();

jest.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  useParams: () => ({ reportId: 'ISS-EK_5CFTRBP' }),
}));
jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string, opts?: object) =>
    opts ? `${key} ${JSON.stringify(opts)}` : key,
  useAuthContext: () => ({ user: mockUser() }),
}));
jest.mock('~/data-provider', () => ({
  useIssueReportsQuery: () => ({
    isLoading: false,
    data: {
      reports: [
        {
          reportId: 'ISS-EK_5CFTRBP',
          description: 'Saving my agent fails with a red error.',
          route: '/agents',
          createdAt: '2026-12-20T14:03:00.000Z',
          stepCount: 9,
          failedCalls: 1,
          lastRunStatus: 'reproduced',
        },
      ],
    },
  }),
  useIssueReportQuery: () => ({ isLoading: false, data: mockReport() }),
  useReplayRunQuery: () => ({ data: mockRun() }),
  useStartReplayMutation: () => ({ mutate: mockStart, isLoading: false, isError: false }),
  useStopReplayMutation: () => ({ mutate: mockStop, isLoading: false }),
}));

const report = (overrides: Partial<TIssueReportDetail> = {}): TIssueReportDetail => ({
  reportId: 'ISS-EK_5CFTRBP',
  description: 'Saving my agent fails with a red error.',
  route: '/agents',
  createdAt: '2026-12-20T14:03:00.000Z',
  stepCount: 2,
  failedCalls: 1,
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0 Safari/537.36',
  diagnosis: 'Agent update failed validation.',
  confidence: 'high',
  steps: [
    { at: '2026-12-20T14:02:05.000Z', kind: 'click', role: 'button', name: 'Save' },
    {
      at: '2026-12-20T14:02:06.000Z',
      kind: 'api',
      method: 'PATCH',
      path: '/api/agents/agent_7f3',
      status: 500,
      ms: 2100,
    },
  ],
  runs: [],
  replay: { available: true },
  ...overrides,
});

const run = (overrides: Partial<TReplayRun> = {}): TReplayRun => ({
  runId: 'r1',
  reportId: 'ISS-EK_5CFTRBP',
  status: 'running',
  actions: [{ at: '2026-12-20T14:30:05.000Z', text: 'Clicked button “Save”' }],
  steps: [{ index: 1, result: 'done', note: 'Clicked Save' }],
  costUsd: 0.31,
  startedAt: '2026-12-20T14:30:00.000Z',
  ...overrides,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockUser.mockReturnValue({ id: 'a1', role: SystemRoles.ADMIN });
  mockReport.mockReturnValue(report());
  mockRun.mockReturnValue(undefined);
});

describe('Bug reports', () => {
  it('panel lists reports and opens one', () => {
    render(<BugReportsPanel />);
    fireEvent.click(screen.getByRole('button', { name: /ISS-EK_5CFTRBP/ }));
    expect(mockNavigate).toHaveBeenCalledWith('/bug-reports/ISS-EK_5CFTRBP');
    expect(screen.getByText('com_ui_replay_status_reproduced')).toBeInTheDocument();
  });

  it('rerun starts a run', () => {
    render(<BugReportPage />);
    fireEvent.click(screen.getByRole('button', { name: 'com_ui_replay_rerun' }));
    expect(mockStart).toHaveBeenCalledWith('ISS-EK_5CFTRBP', expect.anything());
  });

  it('rerun is disabled with the reason when the server has no key', () => {
    mockReport.mockReturnValue(report({ replay: { available: false, reason: 'no_api_key' } }));
    render(<BugReportPage />);
    const button = screen.getByRole('button', { name: 'com_ui_replay_rerun' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription('com_ui_replay_no_key');
  });

  it('a running run shows its state, the last action and a Stop button', () => {
    mockReport.mockReturnValue(
      report({
        runs: [
          { runId: 'r1', status: 'running', costUsd: 0, startedAt: '2026-12-20T14:30:00.000Z' },
        ],
      }),
    );
    mockRun.mockReturnValue(run());
    render(<BugReportPage />);
    expect(screen.getByRole('status')).toHaveTextContent('com_ui_replay_status_running');
    expect(screen.getAllByText('Clicked button “Save”').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'com_ui_replay_rerun' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'com_ui_replay_stop' }));
    expect(mockStop).toHaveBeenCalledWith('r1');
  });

  it('moves focus to the verdict when the run finishes', () => {
    mockReport.mockReturnValue(
      report({
        runs: [
          { runId: 'r1', status: 'running', costUsd: 0, startedAt: '2026-12-20T14:30:00.000Z' },
        ],
      }),
    );
    mockRun.mockReturnValue(run());
    const { rerender } = render(<BugReportPage />);
    mockRun.mockReturnValue(
      run({
        status: 'reproduced',
        finishedAt: '2026-12-20T14:32:10.000Z',
        verdict: { reproduced: true, summary: 'Saving fails again.', evidence: 'PATCH → 500' },
      }),
    );
    rerender(<BugReportPage />);
    expect(screen.getByRole('heading', { name: 'com_ui_replay_status_reproduced' })).toHaveFocus();
    expect(screen.getByText('PATCH → 500')).toBeInTheDocument();
  });

  it('non-admins see the not-allowed message', () => {
    mockUser.mockReturnValue({ id: 'u1', role: SystemRoles.USER });
    render(<BugReportPage />);
    expect(screen.getByText('com_ui_bug_reports_admin_only')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'com_ui_replay_rerun' })).toBeNull();
  });
});
