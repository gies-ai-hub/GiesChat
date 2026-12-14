import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, MessageSquare } from 'lucide-react';
import {
  Table,
  Button,
  TableRow,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableCaption,
  buttonVariants,
} from '@librechat/client';
import type { AppKey } from 'librechat-data-provider';
import type { AppKeyAction } from './parts';
import { KeyActions, ModeChip, StatTile, StatusChip, isPaused } from './parts';
import { formatLastActivity } from '~/components/Admin/activity';
import { GUIDE_PATH, formatTokens } from './format';
import { useLocalize } from '~/hooks';

interface AppKeyDetailProps {
  appKey: AppKey;
  days: number;
  isAdmin: boolean;
  usageAvailable: boolean;
  onBack: () => void;
  onAction: (action: AppKeyAction, appKey: AppKey) => void;
}

/** One key, like the dashboard's drill-down into an agent: its tiles, then its agents. */
export default function AppKeyDetail({
  appKey,
  days,
  isAdmin,
  usageAvailable,
  onBack,
  onAction,
}: AppKeyDetailProps) {
  const localize = useLocalize();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const illinois = appKey.audience != null;
  const keyTokens = appKey.tokensIn + appKey.tokensOut;
  const numeric = 'text-right tabular-nums';

  useEffect(() => {
    headingRef.current?.focus();
  }, [appKey.id]);

  const lastUsed = appKey.lastUsedAt
    ? localize('com_ui_admin_api_last_used', { date: formatLastActivity(appKey.lastUsedAt) ?? '' })
    : localize('com_ui_admin_api_never_used');

  return (
    <section aria-labelledby="app-key-detail-heading">
      <Button variant="ghost" onClick={onBack} className="mb-3 px-2">
        <ArrowLeft className="mr-2 size-4" aria-hidden="true" />
        {localize('com_ui_app_keys_back')}
      </Button>
      <div className="flex flex-wrap items-center gap-2">
        <h2
          id="app-key-detail-heading"
          ref={headingRef}
          tabIndex={-1}
          className="text-xl font-semibold text-text-primary"
        >
          {appKey.name}
        </h2>
        <ModeChip appKey={appKey} />
        <StatusChip appKey={appKey} />
      </div>
      <p className="mb-4 mt-1 text-sm text-text-secondary">
        <span className="font-mono">{appKey.keyPrefix}…</span>
        {' · '}
        {lastUsed}
        {!appKey.mine && appKey.owner != null && ` · ${appKey.owner.name}`}
      </p>
      <div className="mb-6">
        <KeyActions appKey={appKey} isAdmin={isAdmin} onAction={onAction} labelled />
      </div>

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile
          label={localize('com_ui_app_keys_tile_today')}
          value={formatTokens(appKey.tokensToday)}
          sub={localize(
            isPaused(appKey)
              ? 'com_ui_app_keys_tile_today_paused'
              : 'com_ui_app_keys_tile_today_sub',
            { cap: formatTokens(appKey.dailyTokenCap) },
          )}
        />
        {usageAvailable && (
          <>
            <StatTile
              label={localize('com_ui_app_keys_tile_tokens_in')}
              value={formatTokens(appKey.tokensIn)}
              sub={localize('com_ui_app_keys_tile_out_window', {
                out: formatTokens(appKey.tokensOut),
                count: days,
              })}
            />
            <StatTile
              label={localize('com_ui_app_keys_tile_conversations')}
              value={appKey.conversations.toLocaleString()}
              sub={localize('com_ui_admin_last_days', { count: days })}
            />
            <StatTile
              label={localize(
                illinois ? 'com_ui_app_keys_tile_students' : 'com_ui_app_keys_tile_users',
              )}
              value={appKey.users.toLocaleString()}
              sub={localize(
                illinois
                  ? 'com_ui_app_keys_tile_students_sub'
                  : 'com_ui_app_keys_tile_app_users_sub',
              )}
            />
          </>
        )}
      </div>

      <h3 className="mb-3 text-lg font-medium text-text-primary">
        {localize('com_ui_app_keys_agents_heading')}
      </h3>
      {appKey.agents.length === 0 ? (
        <p className="text-sm text-text-secondary">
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
        <div className="markdown-table-wrapper">
          <Table unwrapped className="[&_td]:px-2 [&_th]:px-2">
            <TableCaption className="sr-only">
              {localize('com_ui_app_keys_agents_heading')}
            </TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">{localize('com_ui_app_keys_col_agent')}</TableHead>
                <TableHead scope="col">{localize('com_ui_app_keys_col_model')}</TableHead>
                <TableHead scope="col" className="text-right">
                  {localize('com_ui_app_keys_col_documents')}
                </TableHead>
                {usageAvailable && (
                  <>
                    <TableHead scope="col" className="text-right">
                      {localize('com_ui_app_keys_col_tokens_in')}
                    </TableHead>
                    <TableHead scope="col" className="text-right">
                      {localize('com_ui_app_keys_col_tokens_out')}
                    </TableHead>
                    <TableHead scope="col" className="text-right">
                      {localize('com_ui_app_keys_col_conversations')}
                    </TableHead>
                    <TableHead scope="col">{localize('com_ui_app_keys_col_share')}</TableHead>
                  </>
                )}
                <TableHead scope="col" className="w-px text-right">
                  <span className="sr-only">{localize('com_ui_app_keys_col_actions')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {appKey.agents.map((agent) => {
                const share =
                  keyTokens > 0
                    ? Math.round(((agent.tokensIn + agent.tokensOut) / keyTokens) * 100)
                    : 0;
                return (
                  <TableRow key={agent.id}>
                    <TableCell className="font-medium text-text-primary">{agent.name}</TableCell>
                    <TableCell className="text-text-secondary">{agent.model}</TableCell>
                    <TableCell className={numeric}>{agent.documents}</TableCell>
                    {usageAvailable && (
                      <>
                        <TableCell className={numeric}>{formatTokens(agent.tokensIn)}</TableCell>
                        <TableCell className={numeric}>{formatTokens(agent.tokensOut)}</TableCell>
                        <TableCell className={numeric}>
                          {agent.conversations.toLocaleString()}
                        </TableCell>
                        <TableCell>
                          <span className="flex items-center gap-2">
                            <span
                              aria-hidden="true"
                              className="h-1.5 w-16 overflow-hidden rounded-full bg-surface-secondary"
                            >
                              <span
                                className="block h-full rounded-full bg-[#2a78d6] dark:bg-[#3987e5]"
                                style={{ width: `${share}%` }}
                              />
                            </span>
                            <span className="tabular-nums">{`${share}%`}</span>
                          </span>
                        </TableCell>
                      </>
                    )}
                    <TableCell>
                      {appKey.mine && (
                        <Link
                          to={`/c/new?agent_id=${encodeURIComponent(agent.id)}`}
                          aria-label={localize('com_ui_app_keys_open_agent', { name: agent.name })}
                          className={buttonVariants({ variant: 'ghost', size: 'sm' })}
                        >
                          <MessageSquare className="size-4" aria-hidden="true" />
                        </Link>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      <p className="mt-4 text-sm text-text-secondary">{localize('com_ui_app_keys_agents_note')}</p>
    </section>
  );
}
