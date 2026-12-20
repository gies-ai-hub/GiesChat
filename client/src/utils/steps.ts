import { onApiCall } from 'librechat-data-provider';
import type { TReportStep } from 'librechat-data-provider';

type StepLocation = { pathname: string };
type StepRouter = {
  state: { location: StepLocation };
  subscribe: (fn: (state: { location: StepLocation }) => void) => () => void;
};

const KEY = 'gieschat:steps';
const LIMIT = 50;
const CONTROL = [
  'button',
  'a[href]',
  'summary',
  'input[type=checkbox]',
  'input[type=radio]',
  ...[
    'button',
    'link',
    'tab',
    'menuitem',
    'menuitemcheckbox',
    'menuitemradio',
    'option',
    'checkbox',
    'switch',
    'radio',
  ].map((role) => `[role=${role}]`),
].join(', ');
const TAG_ROLES: Record<string, string> = { A: 'link', SUMMARY: 'summary' };

const load = (): TReportStep[] => {
  try {
    const saved: unknown = JSON.parse(window.sessionStorage.getItem(KEY) ?? '[]');
    return Array.isArray(saved) ? (saved as TReportStep[]).slice(-LIMIT) : [];
  } catch {
    return [];
  }
};

/** Kept in memory as well, so a tab whose storage is blocked (a partitioned embed) still has a log. */
let steps: TReportStep[] = load();
let lastPage: string | undefined;

/** The reporter's recent actions in this tab, oldest first. */
export const readSteps = (): TReportStep[] => [...steps];

/** What makes a poll or a repeated error the same step as an earlier one. */
const repeatKey = (step: TReportStep): string | undefined => {
  if (step.kind === 'api') {
    return `api ${step.method} ${step.path} ${step.status}`;
  }
  return step.kind === 'error' ? `error ${step.message}` : undefined;
};

/** Drops an earlier copy of a repeated poll or error recorded since the last page or click,
 *  so a two-minute wait on a polling screen cannot push the reporter's actions out. */
const withoutRepeat = (log: TReportStep[], step: TReportStep): TReportStep[] => {
  const key = repeatKey(step);
  if (!key) {
    return log;
  }
  for (let i = log.length - 1; i >= 0 && log[i].kind !== 'page' && log[i].kind !== 'click'; i--) {
    if (repeatKey(log[i]) === key) {
      return [...log.slice(0, i), ...log.slice(i + 1)];
    }
  }
  return log;
};

export function recordStep(step: TReportStep): void {
  steps = [...withoutRepeat(steps, step).slice(1 - LIMIT), step];
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(steps));
  } catch {
    return;
  }
}

const clean = (text: string | null | undefined, max: number): string =>
  (text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

const labelledBy = (control: Element): string =>
  (control.getAttribute('aria-labelledby') ?? '')
    .split(/\s+/)
    .map((id) => (id ? document.getElementById(id)?.textContent : '') ?? '')
    .join(' ');

const nameOf = (control: Element): string => {
  if (control.closest('.message-content')) {
    // Text inside a message is what someone typed or an AI wrote (a pasted link can hold a token).
    return clean(control.getAttribute('aria-label'), 80) || `${roleOf(control)} in a message`;
  }
  const own = clean(control.getAttribute('aria-label'), 80) || clean(labelledBy(control), 80);
  if (own) {
    return own;
  }
  if (control instanceof HTMLInputElement) {
    return clean(control.labels?.[0]?.textContent, 80);
  }
  return clean(control.textContent, 80);
};

const roleOf = (control: Element): string => {
  const role = control.getAttribute('role');
  if (role) {
    return role;
  }
  if (control instanceof HTMLInputElement) {
    return control.type;
  }
  return TAG_ROLES[control.tagName] ?? 'button';
};

/** The control a click landed on, named the way a screen reader names it. Never reads a value. */
export function controlName(target: EventTarget | null): { role: string; name: string } | null {
  if (!(target instanceof Element)) {
    return null;
  }
  const control = target.closest(CONTROL);
  if (!control) {
    return null;
  }
  const name = nameOf(control);
  return name ? { role: roleOf(control), name } : null;
}

const now = () => new Date().toISOString();

/** The path only: the query can hold tokens, emails or search words. */
const recordPage = ({ pathname }: StepLocation) => {
  const path = pathname.slice(0, 300);
  if (path === lastPage) {
    return;
  }
  lastPage = path;
  if (path.startsWith('/login')) {
    // Signed out or expired: the next account in this tab must not inherit these steps.
    steps = [];
  }
  recordStep({ at: now(), kind: 'page', path });
};

const recordError = (message: string) => {
  const text = clean(message, 200);
  if (text) {
    recordStep({ at: now(), kind: 'error', message: text });
  }
};

/** Wraps a handler so the step log can never break the click, navigation or error it observes. */
const safely =
  <A extends unknown[]>(fn: (...args: A) => void) =>
  (...args: A) => {
    try {
      fn(...args);
    } catch {
      return;
    }
  };

/**
 * Starts recording pages, clicks, API calls and script errors for bug reports. Records no
 * typing: there is no input, change or key listener. Returns the function that stops it.
 */
export function startStepLog(router: StepRouter): () => void {
  const onClick = safely((event: MouseEvent) => {
    const control = controlName(event.target);
    if (control) {
      recordStep({ at: now(), kind: 'click', ...control });
    }
  });
  const onError = safely((event: ErrorEvent) => recordError(event.message));
  const onRejection = safely((event: PromiseRejectionEvent) =>
    recordError(event.reason instanceof Error ? event.reason.message : String(event.reason)),
  );

  safely(recordPage)(router.state.location);
  const stopRoutes = router.subscribe(safely((state) => recordPage(state.location)));
  const stopApi = onApiCall((call) => recordStep({ at: now(), kind: 'api', ...call }));
  document.addEventListener('click', onClick, true);
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);

  return () => {
    stopRoutes();
    stopApi();
    document.removeEventListener('click', onClick, true);
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
  };
}
