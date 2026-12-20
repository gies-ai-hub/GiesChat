import type { TReportStep } from 'librechat-data-provider';

export const STEP_LIMIT = 50;

const METHOD = /^[A-Z]{3,7}$/;

/** A step as it arrives in a request body: untrusted until `parseStep` rebuilds it. */
type RawStep = { [field: string]: unknown };

const isRawStep = (value: unknown): value is RawStep =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (value: unknown, max: number): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
};

const count = (value: unknown, max: number): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max
    ? value
    : undefined;

const time = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
};

/** A path without its query or fragment, which can hold tokens, emails or search words. */
const bare = (value: unknown): string | undefined =>
  text(typeof value === 'string' ? value.split(/[?#]/)[0] : undefined, 300);

function parseStep(value: unknown): TReportStep | undefined {
  if (!isRawStep(value)) {
    return undefined;
  }
  const at = time(value.at);
  if (!at) {
    return undefined;
  }
  if (value.kind === 'page') {
    const path = bare(value.path);
    return path ? { at, kind: 'page', path } : undefined;
  }
  if (value.kind === 'click') {
    const role = text(value.role, 20);
    const name = text(value.name, 80);
    return role && name ? { at, kind: 'click', role, name } : undefined;
  }
  if (value.kind === 'error') {
    const message = text(value.message, 200);
    return message ? { at, kind: 'error', message } : undefined;
  }
  if (value.kind !== 'api' || typeof value.method !== 'string' || !METHOD.test(value.method)) {
    return undefined;
  }
  const path = bare(value.path);
  const status = count(value.status, 599);
  const ms = count(value.ms, 600000);
  if (!path || status === undefined || ms === undefined) {
    return undefined;
  }
  return { at, kind: 'api', method: value.method, path, status, ms };
}

/**
 * Rebuilds the step log a bug report carries, keeping the last `STEP_LIMIT` entries that are
 * well formed. Unknown kinds and fields are dropped and strings are capped. Returns undefined
 * when nothing survives, so a bad `steps` value can never fail a report.
 */
export function parseSteps(input: unknown): TReportStep[] | undefined {
  if (!Array.isArray(input)) {
    return undefined;
  }
  const steps = input.slice(-STEP_LIMIT).flatMap((value) => parseStep(value) ?? []);
  return steps.length > 0 ? steps : undefined;
}
