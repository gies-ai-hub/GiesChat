import { logger } from '@librechat/data-schemas';
import type { NextFunction, Request, Response } from 'express';
import type { TReplayAvailability } from 'librechat-data-provider';
import type { ReplayCookie } from './driver';
import { isEnabled } from '~/utils/common';

/** The data methods the replay needs; `require('~/models')` in the server provides them all. */
export type ReplayDeps = {
  findUser: (
    criteria: { email: string },
    fields?: string,
  ) => Promise<{ _id: unknown; password?: string } | null>;
  createUser: (data: Record<string, unknown>) => Promise<unknown>;
  createSession: (
    userId: string,
    options?: { expiresIn?: number },
  ) => Promise<{ refreshToken: string }>;
  deleteConvos: (user: string, filter: Record<string, unknown>) => Promise<unknown>;
  deleteUserAgents: (userId: string) => Promise<void>;
  deleteAllUserSessions: (userId: string) => Promise<unknown>;
  deleteAllUserMemories: (userId: string) => Promise<unknown>;
  deleteUserPrompts: (userId: string) => Promise<unknown>;
  deletePresets: (userId: string) => Promise<unknown>;
  deleteSharedLinks: (userId: string) => Promise<unknown>;
};

export const REPLAY_BOT_EMAIL = 'replay-bot@gieschat.invalid';
/** Long enough for one run (5 minutes) with room to spare. */
const SESSION_MS = 900_000;

/**
 * The Replay Bot is a plain USER with no password, so nobody can sign in as it: the only way in
 * is a session the server mints for a rerun. The .invalid address can never receive mail.
 */
export async function ensureReplayBot(deps: ReplayDeps): Promise<string> {
  const existing = await deps.findUser({ email: REPLAY_BOT_EMAIL }, '_id +password');
  if (existing?.password) {
    // Someone registered the address with a password; using it would hand them the run.
    throw new Error(
      `${REPLAY_BOT_EMAIL} belongs to an account that has a password. Delete that account, then rerun.`,
    );
  }
  if (existing) {
    return String(existing._id);
  }
  const id = await deps.createUser({
    provider: 'local',
    email: REPLAY_BOT_EMAIL,
    username: 'replay-bot',
    name: 'Replay Bot',
    avatar: null,
    role: 'USER',
    emailVerified: true,
    termsAccepted: true,
  });
  return String(id);
}

/** The same cookies a normal sign-in sets, scoped to the app's host only. */
export async function botCookies(
  deps: ReplayDeps,
  userId: string,
  appUrl: string,
): Promise<ReplayCookie[]> {
  const { refreshToken } = await deps.createSession(userId, { expiresIn: SESSION_MS });
  const { hostname, protocol } = new URL(appUrl);
  const base = {
    domain: hostname,
    path: '/',
    httpOnly: true,
    secure: protocol === 'https:',
    sameSite: 'Strict' as const,
  };
  return [
    { ...base, name: 'refreshToken', value: refreshToken },
    { ...base, name: 'token_provider', value: 'librechat' },
  ];
}

/** Deletes what the bot made during a run, plus its sessions. Each step runs even if another fails. */
export async function cleanupBotData(deps: ReplayDeps, userId: string): Promise<void> {
  const steps: [string, () => Promise<unknown>][] = [
    ['conversations', () => deps.deleteConvos(userId, {})],
    ['agents', () => deps.deleteUserAgents(userId)],
    ['sessions', () => deps.deleteAllUserSessions(userId)],
    ['memories', () => deps.deleteAllUserMemories(userId)],
    ['prompts', () => deps.deleteUserPrompts(userId)],
    ['presets', () => deps.deletePresets(userId)],
    ['shared links', () => deps.deleteSharedLinks(userId)],
  ];
  for (const [what, run] of steps) {
    try {
      await run();
    } catch (error) {
      // deleteConvos throws when there is nothing to delete, which is the common case
      logger.warn(`[replay] could not clean up the bot's ${what}`, error);
    }
  }
}

/**
 * Route guard for actions that reach other people or the outside world (filing a report, inviting
 * or handing an agent to someone). A report's steps end with the student filing it, so a rerun
 * would otherwise file a new one; this holds even if Claude ignores the prompt.
 */
export function denyReplayBot(req: Request, res: Response, next: NextFunction): void {
  if ((req.user as { email?: string } | undefined)?.email === REPLAY_BOT_EMAIL) {
    res.status(403).json({ message: 'The Replay Bot cannot do this.' });
    return;
  }
  next();
}

/** Rerun needs a Claude key, and can't work while refresh signs everyone in as the guest. */
export function replayAvailability(env: NodeJS.ProcessEnv = process.env): TReplayAvailability {
  if (!env.ANTHROPIC_API_KEY || env.ANTHROPIC_API_KEY === 'user_provided') {
    return { available: false, reason: 'no_api_key' };
  }
  if (isEnabled(env.GIESCHAT_GUEST_LOGIN)) {
    return { available: false, reason: 'guest_login' };
  }
  return { available: true };
}
