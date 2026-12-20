import { useNavigate } from 'react-router-dom';
import { Spinner } from '@librechat/client';
import { useIssueReportsQuery } from '~/data-provider';
import { useLocalize } from '~/hooks';
import { cn } from '~/utils';
import PanelHeader from '~/components/SidePanel/PanelHeader';
import { STATUS_KEY, STATUS_TONE, formatTime } from './format';

const chip = 'rounded-full px-2 py-0.5 text-xs';

/** Admin-only rail panel: filed bug reports, newest first. Opens one on the report page. */
export default function BugReportsPanel() {
  const localize = useLocalize();
  const navigate = useNavigate();
  const { data, isLoading } = useIssueReportsQuery();
  const reports = data?.reports ?? [];

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface-primary-alt px-3 py-4 text-text-primary">
      <PanelHeader className="-mx-3 -mt-4 mb-1" title={localize('com_ui_bug_reports')} />
      <p className="mb-3 px-1 text-xs text-text-secondary">
        {localize('com_ui_bug_reports_subtitle')}
      </p>

      {isLoading && (
        <div className="flex justify-center py-6">
          <Spinner className="size-5" aria-label={localize('com_ui_loading')} />
        </div>
      )}

      {!isLoading && reports.length === 0 && (
        <p className="px-1 text-sm text-text-secondary">{localize('com_ui_bug_reports_empty')}</p>
      )}

      <ul className="flex flex-col gap-1 overflow-y-auto">
        {reports.map((report) => (
          <li key={report.reportId}>
            <button
              type="button"
              onClick={() => navigate(`/bug-reports/${report.reportId}`)}
              className="flex w-full flex-col gap-1 rounded-xl px-3 py-2 text-left text-sm hover:bg-surface-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring-primary"
            >
              <span className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-medium">{report.reportId}</span>
                <span className="shrink-0 text-xs text-text-secondary">
                  {formatTime(report.createdAt)}
                </span>
              </span>
              <span className="line-clamp-1 text-text-primary">{report.description}</span>
              <span className="flex flex-wrap gap-1">
                {report.stepCount === 0 ? (
                  <span className={cn(chip, 'bg-surface-tertiary text-text-secondary')}>
                    {localize('com_ui_bug_report_no_steps_chip')}
                  </span>
                ) : (
                  <>
                    {report.failedCalls > 0 && (
                      <span className={cn(chip, STATUS_TONE.reproduced)}>
                        {localize('com_ui_bug_report_failed_calls', { count: report.failedCalls })}
                      </span>
                    )}
                    <span className={cn(chip, 'bg-surface-tertiary text-text-secondary')}>
                      {localize('com_ui_bug_report_steps', { count: report.stepCount })}
                    </span>
                  </>
                )}
                <span
                  className={cn(
                    chip,
                    report.lastRunStatus
                      ? STATUS_TONE[report.lastRunStatus]
                      : 'bg-surface-tertiary text-text-secondary',
                  )}
                >
                  {localize(
                    report.lastRunStatus
                      ? STATUS_KEY[report.lastRunStatus]
                      : 'com_ui_replay_not_run',
                  )}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
