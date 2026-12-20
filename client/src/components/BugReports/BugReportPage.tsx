import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Button, Spinner } from '@librechat/client';
import { SystemRoles } from 'librechat-data-provider';
import type { TIssueReportDetail } from 'librechat-data-provider';
import type { TranslationKeys } from '~/hooks';
import {
  useIssueReportQuery,
  useReplayRunQuery,
  useStartReplayMutation,
  useStopReplayMutation,
} from '~/data-provider';
import { useAuthContext, useLocalize } from '~/hooks';
import ReplayView, { StepsList } from './ReplayView';
import { STATUS_KEY, browserOf, currentStep, formatTime } from './format';

/** Why Rerun can't be pressed for this report, or null when it can. */
const blockedReason = (report: TIssueReportDetail): TranslationKeys | null => {
  if (report.replay.reason === 'guest_login') {
    return 'com_ui_replay_guest_login';
  }
  if (!report.replay.available) {
    return 'com_ui_replay_no_key';
  }
  return report.stepCount === 0 ? 'com_ui_replay_no_steps' : null;
};

const serverMessage = (error: unknown): string | undefined =>
  (error as { response?: { data?: { message?: string } } } | null)?.response?.data?.message;

function Page({ children }: { children: React.ReactNode }) {
  return (
    <main className="h-full w-full overflow-y-auto text-text-primary">
      <div className="mx-auto w-full max-w-6xl px-4 py-8">{children}</div>
    </main>
  );
}

/** One bug report for admins. Keyed by report, so a run started on one report never shows on another. */
export default function BugReportPage() {
  const { reportId = '' } = useParams();
  return <ReportPage key={reportId} reportId={reportId} />;
}

/** What was filed, the recorded steps, and Claude's reruns. */
function ReportPage({ reportId }: { reportId: string }) {
  const localize = useLocalize();
  const { user } = useAuthContext();
  const isAdmin = user?.role === SystemRoles.ADMIN;
  const { data: report, isLoading } = useIssueReportQuery(reportId, isAdmin);
  const [startedRunId, setStartedRunId] = useState<string>();
  const runId = startedRunId ?? report?.runs[0]?.runId;
  const { data: run } = useReplayRunQuery(isAdmin ? runId : undefined);
  const start = useStartReplayMutation();
  const stop = useStopReplayMutation();

  if (!isAdmin) {
    return (
      <Page>
        <p>{localize('com_ui_bug_reports_admin_only')}</p>
      </Page>
    );
  }
  if (isLoading) {
    return (
      <Page>
        <Spinner className="mx-auto size-5" aria-label={localize('com_ui_loading')} />
      </Page>
    );
  }
  if (!report) {
    return (
      <Page>
        <p>{localize('com_ui_bug_report_not_found')}</p>
      </Page>
    );
  }

  const running = run?.status === 'running';
  const reason = blockedReason(report);
  const earlierRuns = report.runs.filter((item) => item.runId !== run?.runId);
  const current = currentStep(run, report.steps.length);
  // aria-disabled, not disabled: the button keeps keyboard focus when a press starts a run.
  const unavailable = !!reason || running || start.isLoading;

  return (
    <Page>
      <header className="mb-6">
        <h1 className="font-mono text-xl font-semibold">{report.reportId}</h1>
        <p className="mt-1 text-sm text-text-secondary">
          {localize('com_ui_bug_report_filed', {
            time: formatTime(report.createdAt),
            route: report.route ?? '/',
            browser: browserOf(report.userAgent),
          })}
        </p>
      </header>

      {run && (
        <div className="mb-8">
          <ReplayView
            run={run}
            steps={report.steps}
            current={current}
            onStop={() => stop.mutate(run.runId)}
            stopping={stop.isLoading}
          />
        </div>
      )}

      <div className="grid gap-8 lg:grid-cols-2">
        <div className="flex flex-col gap-6">
          <section aria-labelledby="report-wrote">
            <h2 id="report-wrote" className="mb-1 text-sm font-semibold">
              {localize('com_ui_bug_report_what_they_wrote')}
            </h2>
            <p className="whitespace-pre-wrap text-sm">{report.description}</p>
          </section>

          <section aria-labelledby="report-diagnosis">
            <h2 id="report-diagnosis" className="mb-1 text-sm font-semibold">
              {localize('com_ui_bug_report_diagnosis', { confidence: report.confidence })}
            </h2>
            <p className="whitespace-pre-wrap text-sm">{report.diagnosis}</p>
            {report.githubIssueUrl && (
              <a href={report.githubIssueUrl} className="mt-1 inline-block text-sm underline">
                {localize('com_ui_bug_report_github')}
              </a>
            )}
          </section>

          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                onClick={() => {
                  if (unavailable) {
                    return;
                  }
                  start.mutate(report.reportId, {
                    onSuccess: ({ runId: newRunId }) => setStartedRunId(newRunId),
                  });
                }}
                aria-disabled={unavailable}
                className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                aria-describedby={reason ? 'replay-reason' : 'replay-note'}
              >
                {localize(run && !running ? 'com_ui_replay_rerun_again' : 'com_ui_replay_rerun')}
              </Button>
            </div>
            {reason ? (
              <p id="replay-reason" className="text-sm text-text-secondary">
                {localize(reason)}
              </p>
            ) : (
              <p id="replay-note" className="text-sm text-text-secondary">
                {localize('com_ui_replay_note')}
              </p>
            )}
            {/* Always on the page, so the change to "Running" and to the result is announced. */}
            <p role="status" className="sr-only">
              {run ? localize(STATUS_KEY[run.status]) : ''}
            </p>
            {start.isError && (
              <p role="alert" className="text-sm text-red-700 dark:text-red-300">
                {serverMessage(start.error) ?? localize('com_ui_replay_start_failed')}
              </p>
            )}
          </div>

          {earlierRuns.length > 0 && (
            <section aria-labelledby="replay-history">
              <h2 id="replay-history" className="mb-1 text-sm font-semibold">
                {localize('com_ui_replay_history')}
              </h2>
              <ul className="text-sm text-text-secondary">
                {earlierRuns.map((item) => (
                  <li key={item.runId}>
                    {localize('com_ui_replay_history_item', {
                      time: formatTime(item.startedAt),
                      status: localize(STATUS_KEY[item.status]),
                      cost: item.costUsd.toFixed(2),
                    })}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <StepsList steps={report.steps} results={run?.steps} running={running} current={current} />
      </div>
    </Page>
  );
}
