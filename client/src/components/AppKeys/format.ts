/** 412000 → "412K", 1420000 → "1.42M": token counts as people read them on a card. */
export function formatTokens(count: number): string {
  if (count >= 1e6) {
    return `${(count / 1e6).toFixed(2).replace(/\.?0+$/, '')}M`;
  }
  if (count >= 1e3) {
    return `${Math.round(count / 1e3)}K`;
  }
  return String(Math.round(count));
}

/** An Entra application (client) id; the server checks the same shape. */
export const APP_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const NAME_MAX = 100;
export const CAP_MIN = 10_000;
export const GUIDE_PATH = '/docs/use-api.html';
export const SKILL_PATH = '/docs/skills/gieschat-agent-api/SKILL.md';

/** The project's field look: `border-input` meets 3:1 (1.4.11); global CSS removes outlines. */
export const focusRing =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring-primary';
export const fieldClass = `mt-1 w-full rounded-md border border-border-input bg-surface-primary p-2 text-sm text-text-primary placeholder:text-text-tertiary ${focusRing}`;
