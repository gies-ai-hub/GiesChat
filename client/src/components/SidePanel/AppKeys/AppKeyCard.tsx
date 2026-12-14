import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { Button } from '@librechat/client';
import type { AppKey } from 'librechat-data-provider';
import type { TranslationKeys } from '~/hooks';
import { formatLastActivity } from '~/components/Admin/activity';
import { useLocalize } from '~/hooks';
import { GUIDE_PATH, formatTokens } from './format';
import { cn } from '~/utils';

export type AppKeyAction = 'edit' | 'regenerate' | 'revoke' | 'cap';

interface AppKeyCardProps {
  appKey: AppKey;
  isAdmin: boolean;
  usageAvailable: boolean;
  onAction: (action: AppKeyAction, appKey: AppKey) => void;
}

const CAP_WARN = 0.8;

/** Singular and plural of each counted noun on a card. */
const NOUNS = {
  conversations: ['com_ui_app_keys_n_conversations_one', 'com_ui_app_keys_n_conversations_other'],
  users: ['com_ui_app_keys_n_users_one', 'com_ui_app_keys_n_users_other'],
  students: ['com_ui_app_keys_n_students_one', 'com_ui_app_keys_n_students_other'],
  documents: ['com_ui_app_keys_n_documents_one', 'com_ui_app_keys_n_documents_other'],
} satisfies Record<string, [TranslationKeys, TranslationKeys]>;

/** One app key: who can use it, today's use against its cap, its agents, and its actions. */
export default function AppKeyCard({ appKey, isAdmin, usageAvailable, onAction }: AppKeyCardProps) {
  const localize = useLocalize();
  const [open, setOpen] = useState(false);
  const titleId = `app-key-${appKey.id}`;
  const agentsId = `app-key-agents-${appKey.id}`;
  const illinois = appKey.audience != null;
  const counted = (noun: keyof typeof NOUNS, count: number) =>
    localize(NOUNS[noun][count === 1 ? 0 : 1], { n: count.toLocaleString() });

  const used = appKey.tokensToday;
  const cap = appKey.dailyTokenCap;
  const share = cap > 0 ? Math.min(1, used / cap) : 1;
  const capped = used >= cap;
  let barColor = 'bg-green-600';
  if (capped) {
    barColor = 'bg-red-600';
  } else if (share >= CAP_WARN) {
    barColor = 'bg-amber-600';
  }
  const capText = capped
    ? localize('com_ui_app_keys_capped', { cap: formatTokens(cap) })
    : localize(appKey.capIsDefault ? 'com_ui_app_keys_today' : 'com_ui_app_keys_today_custom', {
        used: formatTokens(used),
        cap: formatTokens(cap),
      });

  const usage =
    appKey.conversations > 0
      ? localize('com_ui_app_keys_usage', {
          in: formatTokens(appKey.tokensIn),
          out: formatTokens(appKey.tokensOut),
          conversations: counted('conversations', appKey.conversations),
          people: counted(illinois ? 'students' : 'users', appKey.users),
        })
      : localize('com_ui_app_keys_no_usage');

  const lastUsed = appKey.lastUsedAt
    ? localize('com_ui_admin_api_last_used', {
        date: formatLastActivity(appKey.lastUsedAt) ?? '',
      })
    : localize('com_ui_admin_api_never_used');

  const action = (kind: AppKeyAction) => () => onAction(kind, appKey);

  return (
    <article
      aria-labelledby={titleId}
      className="flex flex-col gap-1.5 rounded-lg border border-border-light bg-surface-primary p-3 text-sm"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={titleId} className="min-w-0 break-words font-semibold text-text-primary">
          {appKey.name}
        </h3>
        <span
          className={cn(
            'rounded-full border px-2 py-0.5 text-xs',
            illinois
              ? 'border-border-medium bg-surface-secondary text-text-primary'
              : 'border-border-light text-text-secondary',
          )}
        >
          {localize(illinois ? 'com_ui_app_keys_mode_illinois' : 'com_ui_app_keys_mode_anyone')}
        </span>
        {appKey.owner != null && !appKey.mine && (
          <span className="text-xs text-text-secondary">{appKey.owner.name}</span>
        )}
      </div>
      <p className="text-xs text-text-secondary">
        <span className="font-mono">{appKey.keyPrefix}…</span>
        {' · '}
        {lastUsed}
      </p>
      {usageAvailable && <p className="text-xs text-text-primary">{usage}</p>}

      <p
        className={cn(
          'text-xs',
          capped ? 'font-medium text-red-700 dark:text-red-400' : 'text-text-secondary',
        )}
      >
        {capText}
      </p>
      {/* The sentence above carries the numbers; the bar only shows them. */}
      <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-surface-tertiary">
        <div
          className={cn('h-full rounded-full', barColor)}
          style={{ width: `${Math.round(share * 100)}%` }}
        />
      </div>

      <div>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={agentsId}
          onClick={() => setOpen((value) => !value)}
          className="flex min-h-6 items-center gap-1 rounded text-xs font-medium text-text-primary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <ChevronRight
            aria-hidden="true"
            className={cn('size-3.5 transition-transform', open && 'rotate-90')}
          />
          {localize('com_ui_app_keys_agents', { count: appKey.agents.length })}
          <span className="sr-only"> {appKey.name}</span>
        </button>
        <div id={agentsId} hidden={!open} className="mt-1">
          {appKey.agents.length === 0 ? (
            <p className="text-xs text-text-secondary">
              {appKey.mine
                ? localize('com_ui_app_keys_no_agents_mine')
                : localize('com_ui_app_keys_no_agents')}{' '}
              {appKey.mine && (
                <a href={GUIDE_PATH} className="underline">
                  {localize('com_ui_app_keys_open_guide')}
                </a>
              )}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {appKey.agents.map((agent) => {
                const agentShare = appKey.tokensIn > 0 ? agent.tokensIn / appKey.tokensIn : 0;
                return (
                  <li key={agent.id} className="rounded-md bg-surface-secondary p-2">
                    <div className="flex items-center gap-2">
                      {appKey.mine ? (
                        <Link
                          to={`/c/new?agent_id=${encodeURIComponent(agent.id)}`}
                          className="min-w-0 flex-1 break-words font-medium text-text-primary underline"
                        >
                          {agent.name}
                        </Link>
                      ) : (
                        <span className="min-w-0 flex-1 break-words font-medium">{agent.name}</span>
                      )}
                      <span className="text-xs text-text-secondary">{agent.model}</span>
                    </div>
                    {usageAvailable && (
                      <>
                        <p className="mt-0.5 text-xs text-text-secondary">
                          {localize('com_ui_app_keys_agent_usage', {
                            in: formatTokens(agent.tokensIn),
                            out: formatTokens(agent.tokensOut),
                            conversations: counted('conversations', agent.conversations),
                            documents: counted('documents', agent.documents),
                          })}
                        </p>
                        <div
                          aria-hidden="true"
                          className="mt-1 h-1 overflow-hidden rounded-full bg-surface-tertiary"
                        >
                          <div
                            className="h-full rounded-full bg-text-secondary"
                            style={{ width: `${Math.round(agentShare * 100)}%` }}
                          />
                        </div>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      <div className="mt-1 flex flex-wrap gap-2">
        {appKey.mine && (
          <Button
            size="sm"
            variant="outline"
            aria-label={localize('com_ui_app_keys_edit_key', { name: appKey.name })}
            onClick={action('edit')}
          >
            {localize('com_ui_app_keys_edit')}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          aria-label={localize('com_ui_app_keys_regenerate_key', { name: appKey.name })}
          onClick={action('regenerate')}
        >
          {localize('com_ui_app_keys_regenerate')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="text-red-700 dark:text-red-400"
          aria-label={localize('com_ui_app_keys_revoke_key', { name: appKey.name })}
          onClick={action('revoke')}
        >
          {localize('com_ui_admin_api_revoke')}
        </Button>
        {isAdmin && (
          <Button
            size="sm"
            variant="outline"
            aria-label={localize('com_ui_app_keys_change_cap_for', { name: appKey.name })}
            onClick={action('cap')}
          >
            {localize('com_ui_app_keys_change_cap')}
          </Button>
        )}
      </div>
    </article>
  );
}
