import type {
  TReplayRun,
  TReplayStatus,
  TReplayStepResult,
  TReportStep,
} from 'librechat-data-provider';
import type { TranslationKeys } from '~/hooks';

export const STATUS_KEY: Record<TReplayStatus, TranslationKeys> = {
  running: 'com_ui_replay_status_running',
  reproduced: 'com_ui_replay_status_reproduced',
  not_reproduced: 'com_ui_replay_status_not_reproduced',
  stopped: 'com_ui_replay_status_stopped',
  failed: 'com_ui_replay_status_failed',
};

export const STEP_RESULT_KEY: Record<TReplayStepResult, TranslationKeys> = {
  done: 'com_ui_replay_step_done',
  failed_again: 'com_ui_replay_step_failed_again',
  passed_now: 'com_ui_replay_step_passed_now',
  not_reached: 'com_ui_replay_step_not_reached',
};

/** Text plus colour for a run status: the text alone carries the meaning. */
export const STATUS_TONE: Record<TReplayStatus, string> = {
  running: 'bg-surface-tertiary text-text-primary',
  reproduced: 'bg-red-500/10 text-red-700 dark:text-red-300',
  not_reproduced: 'bg-green-500/10 text-green-700 dark:text-green-300',
  stopped: 'bg-surface-tertiary text-text-secondary',
  failed: 'bg-amber-500/10 text-amber-800 dark:text-amber-300',
};

/** Circle mark per result; the steps list carries the words. */
export const STEP_MARK: Record<TReplayStepResult, string> = {
  done: '✓',
  passed_now: '✓',
  failed_again: '✕',
  not_reached: '–',
};

const OK_TONE =
  'border-green-700 bg-green-500/15 text-green-700 dark:border-green-300 dark:text-green-300';
export const STEP_TONE: Record<TReplayStepResult, string> = {
  done: OK_TONE,
  passed_now: OK_TONE,
  failed_again: 'border-red-700 bg-red-500/15 text-red-700 dark:border-red-300 dark:text-red-300',
  not_reached: 'border-text-secondary text-text-secondary',
};

/** The step Claude is on while the run goes: the one after the last step it marked. */
export const currentStep = (run: TReplayRun | undefined, total: number): number | null => {
  if (run?.status !== 'running') {
    return null;
  }
  const next = run.steps.reduce((max, step) => Math.max(max, step.index), 0) + 1;
  return next <= total ? next : null;
};

export const describeStep = (step: TReportStep): string => {
  switch (step.kind) {
    case 'page':
      return step.path;
    case 'click':
      return `${step.role} “${step.name}”`;
    case 'api':
      return `${step.method} ${step.path} → ${step.status || 'no answer'} (${step.ms} ms)`;
    case 'error':
      return step.message;
  }
};

export const isFailedStep = (step: TReportStep): boolean =>
  step.kind === 'error' || (step.kind === 'api' && (step.status === 0 || step.status >= 400));

const BROWSERS: [RegExp, string][] = [
  [/Edg\//, 'Edge'],
  [/Firefox\//, 'Firefox'],
  [/Chrome\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];
const SYSTEMS: [RegExp, string][] = [
  [/iPhone|iPad/, 'iOS'],
  [/Android/, 'Android'],
  [/Mac OS X/, 'macOS'],
  [/Windows/, 'Windows'],
  [/Linux/, 'Linux'],
];
const firstMatch = (list: [RegExp, string][], text: string) =>
  list.find(([pattern]) => pattern.test(text))?.[1];

/** "Chrome on macOS" from a user agent; good enough for a report header. */
export const browserOf = (userAgent = ''): string => {
  const browser = firstMatch(BROWSERS, userAgent) ?? 'a browser';
  const os = firstMatch(SYSTEMS, userAgent);
  return os ? `${browser} on ${os}` : browser;
};

export const formatTime = (iso: string): string =>
  new Date(iso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

export const formatDuration = (from: string, to?: string): string => {
  const seconds = Math.max(
    0,
    Math.round(((to ? Date.parse(to) : Date.now()) - Date.parse(from)) / 1000),
  );
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes} min ${seconds % 60} s` : `${seconds} s`;
};
