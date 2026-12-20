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
const mockParams = jest.fn();

jest.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  useParams: () => mockParams(),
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
  useReplayRunQuery: (runId?: string) => ({ data: runId ? mockRun(runId) : undefined }),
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
  mockParams.mockReturnValue({ reportId: 'ISS-EK_5CFTRBP' });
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
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAccessibleDescription('com_ui_replay_no_key');
    fireEvent.click(button);
    expect(mockStart).not.toHaveBeenCalled();
  });

  it('rerun stays focusable while it is unavailable, so keyboard focus is not lost', () => {
    mockReport.mockReturnValue(
      report({
        runs: [
          { runId: 'r1', status: 'running', costUsd: 0, startedAt: '2026-12-20T14:30:00.000Z' },
        ],
      }),
    );
    mockRun.mockReturnValue(run());
    render(<BugReportPage />);
    const button = screen.getByRole('button', { name: 'com_ui_replay_rerun' });
    expect(button).not.toBeDisabled();
    button.focus();
    expect(button).toHaveFocus();
  });

  it('the status region is on the page before a run starts, so the start is announced', () => {
    render(<BugReportPage />);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it("opening another report does not show the previous report's run", () => {
    mockStart.mockImplementation((_id, { onSuccess }) => onSuccess({ runId: 'r9' }));
    mockRun.mockImplementation((id: string) => (id === 'r9' ? run({ runId: 'r9' }) : undefined));
    const { rerender } = render(<BugReportPage />);
    fireEvent.click(screen.getByRole('button', { name: 'com_ui_replay_rerun' }));
    expect(screen.getByRole('button', { name: 'com_ui_replay_stop' })).toBeInTheDocument();

    mockParams.mockReturnValue({ reportId: 'ISS-OTHER_0001' });
    mockReport.mockReturnValue(report({ reportId: 'ISS-OTHER_0001' }));
    rerender(<BugReportPage />);
    expect(screen.queryByRole('button', { name: 'com_ui_replay_stop' })).toBeNull();
    expect(screen.getByRole('button', { name: 'com_ui_replay_rerun' })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    );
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
    expect(screen.getByRole('button', { name: 'com_ui_replay_rerun' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: 'com_ui_replay_stop' }));
    expect(mockStop).toHaveBeenCalledWith('r1');
  });

  it('marks the step Claude is on once, and draws the band and circles for sighted users only', () => {
    mockReport.mockReturnValue(
      report({
        runs: [
          { runId: 'r1', status: 'running', costUsd: 0, startedAt: '2026-12-20T14:30:00.000Z' },
        ],
      }),
    );
    mockRun.mockReturnValue(run());
    const { container } = render(<BugReportPage />);
    const now = container.querySelectorAll('[aria-current="step"]');
    expect(now).toHaveLength(1);
    expect(now[0]).toHaveTextContent('PATCH /api/agents/agent_7f3');
    expect(now[0]).toHaveTextContent('com_ui_replay_step_now');
    const band = screen.getByText(/com_ui_replay_step_of/);
    expect(band).toHaveTextContent('"index":2');
    expect(band.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(container.querySelector('ol[aria-hidden="true"]')?.children).toHaveLength(2);
  });

  it('marks no step once every step is ticked off or the run has ended', () => {
    const runs = [
      {
        runId: 'r1',
        status: 'running' as const,
        costUsd: 0,
        startedAt: '2026-12-20T14:30:00.000Z',
      },
    ];
    mockReport.mockReturnValue(report({ runs }));
    mockRun.mockReturnValue(
      run({
        steps: [
          { index: 1, result: 'done', note: '' },
          { index: 2, result: 'failed_again', note: '' },
        ],
      }),
    );
    const { container, rerender } = render(<BugReportPage />);
    expect(container.querySelector('[aria-current="step"]')).toBeNull();
    mockRun.mockReturnValue(run({ status: 'reproduced', finishedAt: '2026-12-20T14:31:00.000Z' }));
    rerender(<BugReportPage />);
    expect(container.querySelector('[aria-current="step"]')).toBeNull();
    expect(screen.queryByText(/com_ui_replay_step_of/)).not.toBeInTheDocument();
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
    const heading = screen.getByRole('heading', { name: 'com_ui_replay_status_reproduced' });
    expect(heading).toHaveFocus();
    // The focused heading must show a focus ring, not hide it.
    expect(heading).toHaveClass('focus:ring-2');
    expect(heading).not.toHaveClass('focus:outline-none');
    expect(screen.getByText('PATCH → 500')).toBeInTheDocument();
  });

  it('non-admins see the not-allowed message', () => {
    mockUser.mockReturnValue({ id: 'u1', role: SystemRoles.USER });
    render(<BugReportPage />);
    expect(screen.getByText('com_ui_bug_reports_admin_only')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'com_ui_replay_rerun' })).toBeNull();
  });
});
