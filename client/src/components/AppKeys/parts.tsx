import { Pencil, RefreshCw, Gauge, Trash2 } from 'lucide-react';
import { Button, TooltipAnchor } from '@librechat/client';
import type { AppKey } from 'librechat-data-provider';
import { useLocalize } from '~/hooks';
import { formatTokens } from './format';
import { cn } from '~/utils';

export type AppKeyAction = 'edit' | 'regenerate' | 'revoke' | 'cap';

const CAP_WARN = 0.8;
const CHIP = 'rounded-full border px-2 text-[11px] font-semibold whitespace-nowrap';

export const isPaused = (appKey: AppKey): boolean => appKey.tokensToday >= appKey.dailyTokenCap;

/** The Agent dashboard's KPI tile. */
export function StatTile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-border-light bg-surface-primary p-4">
      <p className="text-xs text-text-secondary">{label}</p>
      <p className="text-3xl font-semibold tabular-nums text-text-primary">{value}</p>
      {sub != null && <p className="text-xs text-text-secondary">{sub}</p>}
    </div>
  );
}

export function ModeChip({ appKey }: { appKey: AppKey }) {
  const localize = useLocalize();
  return appKey.audience != null ? (
    <span
      className={cn(
        CHIP,
        'border-orange-200 bg-orange-50 text-orange-800 dark:border-orange-900 dark:bg-orange-950 dark:text-orange-300',
      )}
    >
      {localize('com_ui_app_keys_mode_illinois')}
    </span>
  ) : (
    <span
      className={cn(
        CHIP,
        'border-indigo-200 bg-indigo-50 text-indigo-800 dark:border-indigo-900 dark:bg-indigo-950 dark:text-indigo-200',
      )}
    >
      {localize('com_ui_app_keys_mode_anyone')}
    </span>
  );
}

export function StatusChip({ appKey }: { appKey: AppKey }) {
  const localize = useLocalize();
  return isPaused(appKey) ? (
    <span
      className={cn(
        CHIP,
        'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200',
      )}
    >
      {localize('com_ui_app_keys_status_paused')}
    </span>
  ) : (
    <span
      className={cn(
        CHIP,
        'border-green-200 bg-green-50 text-green-900 dark:border-green-900 dark:bg-green-950 dark:text-green-200',
      )}
    >
      {localize('com_ui_app_keys_status_live')}
    </span>
  );
}

/** Today's tokens against the cap: the sentence carries the numbers, the bar only shows them. */
export function CapMeter({ appKey }: { appKey: AppKey }) {
  const localize = useLocalize();
  const share =
    appKey.dailyTokenCap > 0 ? Math.min(1, appKey.tokensToday / appKey.dailyTokenCap) : 1;
  let color = 'bg-green-600';
  if (isPaused(appKey)) {
    color = 'bg-red-600';
  } else if (share >= CAP_WARN) {
    color = 'bg-amber-600';
  }
  return (
    <div className="min-w-36">
      <p className="mb-1 text-xs text-text-secondary">
        {isPaused(appKey)
          ? localize('com_ui_app_keys_paused_short', { cap: formatTokens(appKey.dailyTokenCap) })
          : localize('com_ui_app_keys_today_short', {
              used: formatTokens(appKey.tokensToday),
              cap: formatTokens(appKey.dailyTokenCap),
            })}
      </p>
      <span
        aria-hidden="true"
        className="block h-1.5 overflow-hidden rounded-full bg-surface-tertiary"
      >
        <span
          className={cn('block h-full rounded-full', color)}
          style={{ width: `${Math.round(share * 100)}%` }}
        />
      </span>
    </div>
  );
}

/**
 * Edit (owner only), Regenerate, Change daily cap (admins only), Revoke. Icons with tooltips in
 * the table, like the dashboard's agent actions; labelled buttons on a key's own view.
 */
export function KeyActions({
  appKey,
  isAdmin,
  onAction,
  labelled = false,
}: {
  appKey: AppKey;
  isAdmin: boolean;
  onAction: (action: AppKeyAction, appKey: AppKey) => void;
  labelled?: boolean;
}) {
  const localize = useLocalize();
  const actions = [
    appKey.mine && {
      action: 'edit' as const,
      Icon: Pencil,
      text: localize('com_ui_app_keys_edit'),
      name: localize('com_ui_app_keys_edit_key', { name: appKey.name }),
    },
    {
      action: 'regenerate' as const,
      Icon: RefreshCw,
      text: localize('com_ui_app_keys_regenerate'),
      name: localize('com_ui_app_keys_regenerate_key', { name: appKey.name }),
    },
    isAdmin && {
      action: 'cap' as const,
      Icon: Gauge,
      text: localize('com_ui_app_keys_change_cap'),
      name: localize('com_ui_app_keys_change_cap_for', { name: appKey.name }),
    },
    {
      action: 'revoke' as const,
      Icon: Trash2,
      text: localize('com_ui_admin_api_revoke'),
      name: localize('com_ui_app_keys_revoke_key', { name: appKey.name }),
    },
  ].filter(Boolean) as {
    action: AppKeyAction;
    Icon: typeof Pencil;
    text: string;
    name: string;
  }[];

  const danger = (action: AppKeyAction) =>
    action === 'revoke' ? 'text-red-700 dark:text-red-400' : undefined;

  if (labelled) {
    return (
      <div className="flex flex-wrap gap-2">
        {actions.map(({ action, Icon, text, name }) => (
          <Button
            key={action}
            variant="outline"
            aria-label={name}
            className={danger(action)}
            onClick={() => onAction(action, appKey)}
          >
            <Icon className="size-4" aria-hidden="true" />
            {text}
          </Button>
        ))}
      </div>
    );
  }
  return (
    <span className="flex justify-end gap-1">
      {actions.map(({ action, Icon, text, name }) => (
        <TooltipAnchor
          key={action}
          description={text}
          render={
            <Button
              size="sm"
              variant="ghost"
              type="button"
              aria-label={name}
              className={danger(action)}
              onClick={() => onAction(action, appKey)}
            >
              <Icon className="size-4" aria-hidden="true" />
            </Button>
          }
        />
      ))}
    </span>
  );
}
