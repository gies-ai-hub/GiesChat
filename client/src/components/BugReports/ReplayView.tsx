import { useEffect, useRef } from 'react';
import { Button } from '@librechat/client';
import type { TReplayRun, TReportStep } from 'librechat-data-provider';
import { useLocalize } from '~/hooks';
import { cn } from '~/utils';
import {
  STATUS_KEY,
  STATUS_TONE,
  STEP_RESULT_KEY,
  describeStep,
  formatDuration,
  formatTime,
  isFailedStep,
} from './format';

const LOG_LINES = 12;

type Props = {
  run: TReplayRun;
  steps: TReportStep[];
  onStop: () => void;
  stopping: boolean;
};

/** One rerun as it happens: state, live picture, Claude's actions, the steps checklist, the verdict. */
export default function ReplayView({ run, steps, onStop, stopping }: Props) {
  const localize = useLocalize();
  const verdictRef = useRef<HTMLHeadingElement>(null);
  const previousStatus = useRef(run.status);
  const running = run.status === 'running';
  const lastAction =
    run.actions[run.actions.length - 1]?.text ?? localize('com_ui_replay_starting');

  useEffect(() => {
    if (previousStatus.current === 'running' && run.status !== 'running') {
      verdictRef.current?.focus();
    }
    previousStatus.current = run.status;
  }, [run.status]);

  return (
    <section aria-labelledby="replay-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 id="replay-heading" className="sr-only">
            {localize('com_ui_replay_log')}
          </h2>
          {/* The page's status region announces the state; the action line changes too often. */}
          <p className="text-sm font-semibold text-text-primary">
            {localize(STATUS_KEY[run.status])}
          </p>
          {running && <p className="truncate text-sm text-text-secondary">{lastAction}</p>}
        </div>
        {running && (
          <Button variant="outline" size="sm" onClick={onStop} disabled={stopping}>
            {localize('com_ui_replay_stop')}
          </Button>
        )}
      </div>

      <div className="overflow-hidden rounded-xl border border-border-light bg-surface-secondary">
        {run.screenshot ? (
          <img
            src={`data:image/jpeg;base64,${run.screenshot}`}
            alt={localize('com_ui_replay_frame_alt', { action: lastAction })}
            className="block aspect-[8/5] w-full object-contain"
          />
        ) : (
          <p className="flex aspect-[8/5] items-center justify-center p-4 text-center text-sm text-text-secondary">
            {localize('com_ui_replay_waiting_frame')}
          </p>
        )}
      </div>

      {(run.verdict || !running) && (
        <div className={cn('rounded-xl border border-border-light p-4', STATUS_TONE[run.status])}>
          <h3
            ref={verdictRef}
            tabIndex={-1}
            className="rounded text-base font-semibold focus:ring-2 focus:ring-ring"
          >
            {localize(STATUS_KEY[run.status])}
          </h3>
          {run.verdict && <p className="mt-1 text-sm">{run.verdict.summary}</p>}
          {run.verdict?.evidence && (
            <p className="mt-2 text-sm">
              <span className="font-semibold">{localize('com_ui_replay_evidence')}: </span>
              <code className="break-words">{run.verdict.evidence}</code>
            </p>
          )}
          {run.error && <p className="mt-1 text-sm">{run.error}</p>}
          <p className="mt-2 text-xs">
            {localize('com_ui_replay_stats', {
              actions: run.actions.length,
              duration: formatDuration(run.startedAt, run.finishedAt),
              cost: run.costUsd.toFixed(2),
            })}
          </p>
        </div>
      )}

      {run.actions.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-semibold text-text-primary">
            {localize('com_ui_replay_log')}
          </h3>
          <ol className="flex flex-col gap-1 text-sm">
            {run.actions.slice(-LOG_LINES).map((action, i) => (
              <li key={`${action.at}-${i}`} className="flex gap-2">
                <time dateTime={action.at} className="shrink-0 text-xs text-text-secondary">
                  {formatTime(action.at)}
                </time>
                <span className="min-w-0 break-words">{action.text}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      <StepsList steps={steps} results={run.steps} running={running} />
    </section>
  );
}

type StepsListProps = {
  steps: TReportStep[];
  results?: TReplayRun['steps'];
  running?: boolean;
};

/** The report's recorded steps, each with what the rerun found (when there is a run). */
export function StepsList({ steps, results, running = false }: StepsListProps) {
  const localize = useLocalize();
  const byIndex = new Map((results ?? []).map((step) => [step.index, step]));
  const unmarked = running ? 'com_ui_replay_step_waiting' : 'com_ui_replay_step_not_reached';
  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold text-text-primary">
        {localize('com_ui_bug_report_recorded_steps')}
      </h3>
      <ol className="flex flex-col gap-1 text-sm">
        {steps.map((step, i) => {
          const result = byIndex.get(i + 1);
          return (
            <li key={`${step.at}-${i}`} className="flex flex-wrap items-baseline gap-2">
              <span className="w-5 shrink-0 text-right text-xs text-text-secondary">{i + 1}.</span>
              <span className="rounded bg-surface-tertiary px-1.5 text-xs">{step.kind}</span>
              <span className={cn('min-w-0 break-words', isFailedStep(step) && 'font-medium')}>
                {describeStep(step)}
              </span>
              {results && (
                <span className="text-xs text-text-secondary">
                  {localize(result ? STEP_RESULT_KEY[result.result] : unmarked)}
                  {result?.note ? ` · ${result.note}` : ''}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
