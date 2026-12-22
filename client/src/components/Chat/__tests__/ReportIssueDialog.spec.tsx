import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import type { TReportStep, TSubmitIssueRequest } from 'librechat-data-provider';
import ReportIssueDialog from '../ReportIssueDialog';

const at = '2026-12-20T09:00:00.000Z';
const threeSteps: TReportStep[] = [
  { at, kind: 'page', path: '/admin' },
  { at, kind: 'click', role: 'button', name: 'Edit agent' },
  { at, kind: 'api', method: 'PATCH', path: '/api/agents/a1', status: 500, ms: 2140 },
];

const mockReadSteps = jest.fn<TReportStep[], []>();
const mockMutate = jest.fn();
const mockReset = jest.fn();
let mockUser: { email?: string; provider?: string } | undefined;

jest.mock('recoil', () => ({
  ...jest.requireActual('recoil'),
  useRecoilValue: () => null,
}));
jest.mock('~/store', () => ({ __esModule: true, default: { embed: 'embed' } }));
jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string, opts?: object) =>
    opts ? `${key} ${JSON.stringify(opts)}` : key,
  useAuthContext: () => ({ user: mockUser }),
}));
jest.mock('~/utils/steps', () => ({ readSteps: () => mockReadSteps() }));
jest.mock('~/data-provider', () => ({
  useSubmitIssueMutation: () => ({
    mutate: mockMutate,
    reset: mockReset,
    isLoading: false,
    isError: false,
  }),
}));

const openDialog = () => {
  render(<ReportIssueDialog />);
  fireEvent.click(screen.getByRole('button', { name: 'com_ui_report_issue' }));
  fireEvent.change(screen.getByLabelText('com_ui_report_what_happened'), {
    target: { value: 'The agent editor refused my changes twice.' },
  });
};
const send = () => fireEvent.click(screen.getByRole('button', { name: 'com_ui_report_submit' }));
const fileReport = () => {
  openDialog();
  send();
};

beforeEach(() => {
  mockUser = { email: 'jlee42@illinois.edu', provider: 'openid' };
  mockMutate.mockImplementation(
    (_payload: TSubmitIssueRequest, options: { onSuccess: (data: unknown) => void }) =>
      options.onSuccess({ reportId: 'ISS-1', diagnosis: 'd', confidence: 'low', evidenceCount: 0 }),
  );
});

describe('ReportIssueDialog step log', () => {
  it('sends the step log with the report', () => {
    mockReadSteps.mockReturnValue(threeSteps);
    fileReport();

    expect(mockMutate).toHaveBeenCalledTimes(1);
    expect(mockMutate.mock.calls[0][0].steps).toEqual(threeSteps);
  });

  it('shows how many steps were sent', () => {
    mockReadSteps.mockReturnValue(threeSteps);
    fileReport();

    expect(screen.getByText('com_ui_report_steps_sent {"count":3}')).toBeInTheDocument();
  });

  it('sends the page path without its query', () => {
    window.history.pushState({}, '', '/agents?q=my+private+search');
    mockReadSteps.mockReturnValue([]);
    fileReport();

    expect(mockMutate.mock.calls[0][0].route).toBe('/agents');
    window.history.pushState({}, '', '/');
  });

  it('hides the count when no steps were sent', () => {
    mockReadSteps.mockReturnValue([]);
    fileReport();

    expect(screen.getByText('com_ui_report_received')).toBeInTheDocument();
    expect(screen.queryByText(/com_ui_report_steps_sent/)).not.toBeInTheDocument();
  });
});

describe('ReportIssueDialog email opt-in', () => {
  beforeEach(() => mockReadSteps.mockReturnValue([]));

  it('is off by default and sends no opt-in', () => {
    openDialog();
    const box = screen.getByRole('checkbox', { name: 'com_ui_report_notify_label' });
    expect(box).not.toBeChecked();
    expect(box).toHaveAccessibleDescription(
      'com_ui_report_notify_hint {"email":"jlee42@illinois.edu"}',
    );
    send();
    expect(mockMutate.mock.calls[0][0].notify).toBeFalsy();
    expect(screen.queryByText(/com_ui_report_notify_sent/)).not.toBeInTheDocument();
  });

  it('sends the opt-in when ticked and says where the email goes', () => {
    openDialog();
    fireEvent.click(screen.getByRole('checkbox', { name: 'com_ui_report_notify_label' }));
    send();
    expect(mockMutate.mock.calls[0][0].notify).toBe(true);
    expect(
      screen.getByText('com_ui_report_notify_sent {"email":"jlee42@illinois.edu"}'),
    ).toBeInTheDocument();
  });

  it('is not offered to guests or accounts without an email', () => {
    mockUser = { email: 'g@gieschat.local', provider: 'guest' };
    openDialog();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });
});

describe('ReportIssueDialog contrast', () => {
  it('draws Submit on the deep submit orange, not the bright brand orange (WCAG 1.4.3)', () => {
    openDialog();
    const submit = screen.getByRole('button', { name: 'com_ui_report_submit' });
    expect(submit).toHaveClass('bg-surface-submit');
    expect(submit.className).not.toContain('--illini-orange)');
  });
});
