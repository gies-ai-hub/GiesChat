import {
  Table,
  TableRow,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableCaption,
} from '@librechat/client';
import type { AppKey } from 'librechat-data-provider';
import type { AppKeyAction } from './parts';
import { CapMeter, KeyActions, ModeChip, StatusChip } from './parts';
import { formatLastActivity } from '~/components/Admin/activity';
import { formatTokens } from './format';
import { useLocalize } from '~/hooks';

interface AppKeyTableProps {
  keys: AppKey[];
  all: boolean;
  isAdmin: boolean;
  usageAvailable: boolean;
  onSelect: (appKey: AppKey) => void;
  onAction: (action: AppKeyAction, appKey: AppKey) => void;
}

/** One row per app key, like the Agent dashboard's usage table; the name opens the key. */
export default function AppKeyTable({
  keys,
  all,
  isAdmin,
  usageAvailable,
  onSelect,
  onAction,
}: AppKeyTableProps) {
  const localize = useLocalize();
  const numeric = 'text-right tabular-nums';

  return (
    <div className="markdown-table-wrapper">
      <Table unwrapped className="[&_td]:px-2 [&_th]:px-2">
        <TableCaption className="sr-only">
          {localize(all ? 'com_ui_app_keys_caption_all' : 'com_ui_app_keys_caption_mine')}
        </TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">{localize('com_ui_app_keys_col_key')}</TableHead>
            <TableHead scope="col">{localize('com_ui_app_keys_col_who')}</TableHead>
            <TableHead scope="col">{localize('com_ui_app_keys_col_status')}</TableHead>
            <TableHead scope="col">{localize('com_ui_app_keys_col_today')}</TableHead>
            <TableHead scope="col" className="text-right">
              {localize('com_ui_app_keys_col_agents')}
            </TableHead>
            {usageAvailable && (
              <>
                <TableHead scope="col" className="text-right">
                  {localize('com_ui_app_keys_col_tokens_in')}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {localize('com_ui_app_keys_col_conversations')}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {localize('com_ui_app_keys_col_users')}
                </TableHead>
              </>
            )}
            <TableHead scope="col">{localize('com_ui_app_keys_col_last_used')}</TableHead>
            <TableHead scope="col" className="w-px text-right">
              <span className="sr-only">{localize('com_ui_app_keys_col_actions')}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {keys.map((appKey) => (
            <TableRow key={appKey.id}>
              <TableCell>
                <button
                  type="button"
                  onClick={() => onSelect(appKey)}
                  className="rounded text-left font-medium text-text-primary underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring-primary dark:focus-visible:outline-border-heavy"
                >
                  {appKey.name}
                </button>
                <span className="block font-mono text-xs text-text-secondary">
                  {appKey.keyPrefix}…
                </span>
                {all && appKey.owner != null && !appKey.mine && (
                  <span className="block text-xs text-text-secondary">{appKey.owner.name}</span>
                )}
              </TableCell>
              <TableCell>
                <ModeChip appKey={appKey} />
              </TableCell>
              <TableCell>
                <StatusChip appKey={appKey} />
              </TableCell>
              <TableCell>
                <CapMeter appKey={appKey} />
              </TableCell>
              <TableCell className={numeric}>{appKey.agents.length}</TableCell>
              {usageAvailable && (
                <>
                  <TableCell className={numeric}>{formatTokens(appKey.tokensIn)}</TableCell>
                  <TableCell className={numeric}>{appKey.conversations.toLocaleString()}</TableCell>
                  <TableCell className={numeric}>{appKey.users.toLocaleString()}</TableCell>
                </>
              )}
              <TableCell className="whitespace-nowrap text-text-secondary">
                {appKey.lastUsedAt
                  ? formatLastActivity(appKey.lastUsedAt)
                  : localize('com_ui_admin_api_never_used')}
              </TableCell>
              <TableCell>
                <KeyActions appKey={appKey} isAdmin={isAdmin} onAction={onAction} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
