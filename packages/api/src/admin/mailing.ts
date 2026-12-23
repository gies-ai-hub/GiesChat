import { logger, runAsSystem } from '@librechat/data-schemas';
import type { MailingMethods } from '@librechat/data-schemas';
import { isLeader } from '~/cluster';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_INTERVAL_MS = 60 * 60 * 1000;

export type MailingListDeps = Pick<MailingMethods, 'getMailingSyncedAt' | 'syncMailingList'>;

/** Updates the update-email mailing list if a week has passed; true when it did. */
export async function refreshMailingList(
  deps: MailingListDeps,
  now: Date = new Date(),
): Promise<boolean> {
  const syncedAt = await deps.getMailingSyncedAt();
  if (syncedAt != null && now.getTime() - syncedAt.getTime() < WEEK_MS) {
    return false;
  }
  const { added, total } = await deps.syncMailingList();
  logger.info(`[mailing] mailing list updated: ${added} new, ${total} in total`);
  return true;
}

/**
 * Checks hourly, leader only, because a seven-day timer would restart with every deploy.
 * `MAILING_LIST_INTERVAL_MS=0` turns it off.
 */
export function startMailingList(deps: MailingListDeps): NodeJS.Timeout | null {
  const intervalMs = Number(process.env.MAILING_LIST_INTERVAL_MS ?? DEFAULT_INTERVAL_MS);
  if (!intervalMs) {
    logger.info('[mailing] Mailing list updates disabled by MAILING_LIST_INTERVAL_MS=0');
    return null;
  }
  const run = async () => {
    try {
      if (await isLeader()) {
        await runAsSystem(() => refreshMailingList(deps));
      }
    } catch (error) {
      logger.error('[mailing] mailing list update failed', error);
    }
  };
  const interval = setInterval(run, intervalMs);
  interval.unref?.();
  return interval;
}
