import { useRef, useState } from 'react';
import {
  Button,
  Switch,
  Spinner,
  OGDialog,
  OGDialogTitle,
  OGDialogContent,
  OGDialogDescription,
  useToastContext,
} from '@librechat/client';
import type { AppKey, AppKeysParams, AppKeySecretResponse } from 'librechat-data-provider';
import type { AppKeyAction } from './AppKeyCard';
import type { AppKeySecret } from './AppKeySecretDialog';
import {
  useAppKeysQuery,
  useRevokeAppKeyMutation,
  useRegenerateAppKeyMutation,
} from '~/data-provider';
import AppKeySecretDialog from './AppKeySecretDialog';
import AppKeyFormDialog from './AppKeyFormDialog';
import AppKeyCapDialog from './AppKeyCapDialog';
import { NotificationSeverity } from '~/common';
import AppKeyCard from './AppKeyCard';
import { focusRing, formatTokens } from './format';
import { cn } from '~/utils';
import { useLocalize } from '~/hooks';

type Window = NonNullable<AppKeysParams['days']>;
const WINDOWS: Window[] = [7, 30, 90];

type Dialog =
  | { kind: 'new' }
  | { kind: 'edit' | 'regenerate' | 'revoke' | 'cap'; appKey: AppKey }
  | { kind: 'secret'; secret: AppKeySecret };

/**
 * The API keys panel: one key per app. The app's server uses its key to create agents,
 * upload their documents and chat with them; here the owner sees what each key made and
 * spent, and admins see and stop everyone's.
 */
export default function AppKeysPanel() {
  const localize = useLocalize();
  const { showToast } = useToastContext();
  const [days, setDays] = useState<Window>(30);
  const [allUsers, setAllUsers] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const newKeyRef = useRef<HTMLButtonElement>(null);
  /** A revoked key's card is gone, so its dialog hands focus to New key instead. */
  const focusNewKey = useRef(false);
  const { data, isLoading, isFetching, error } = useAppKeysQuery(
    allUsers ? { days, view: 'admin' } : { days },
  );
  const regenerate = useRegenerateAppKeyMutation();
  const revoke = useRevokeAppKeyMutation();

  const keys = data?.keys ?? [];
  const isAdmin = data?.isAdmin === true;
  const usageAvailable = data?.usageAvailable !== false;
  const defaultCap = data?.defaultDailyTokenCap ?? 0;
  const close = () => setDialog(null);
  const fail = () =>
    showToast({ message: localize('com_ui_app_keys_error'), severity: NotificationSeverity.ERROR });

  const totals = keys.reduce(
    (sum, key) => ({
      in: sum.in + key.tokensIn,
      out: sum.out + key.tokensOut,
      conversations: sum.conversations + key.conversations,
    }),
    { in: 0, out: 0, conversations: 0 },
  );

  const onAction = (kind: AppKeyAction, appKey: AppKey) => setDialog({ kind, appKey });

  const onCreated = (result: AppKeySecretResponse) =>
    setDialog({
      kind: 'secret',
      secret: {
        name: result.appKey.name,
        key: result.key,
        audience: result.appKey.audience,
        regenerated: false,
      },
    });

  const confirmRegenerate = (appKey: AppKey) =>
    regenerate.mutate(appKey.id, {
      onSuccess: (fresh) => {
        if (appKey.mine) {
          setDialog({
            kind: 'secret',
            secret: {
              name: appKey.name,
              key: fresh.key,
              audience: appKey.audience,
              regenerated: true,
            },
          });
          return;
        }
        close();
        showToast({
          message: localize('com_ui_app_keys_regenerated_other', {
            owner: appKey.owner?.name ?? '',
          }),
          severity: NotificationSeverity.SUCCESS,
        });
      },
      onError: fail,
    });

  const confirmRevoke = (appKey: AppKey) =>
    revoke.mutate(appKey.id, {
      onSuccess: () => {
        close();
        showToast({
          message: localize('com_ui_app_keys_revoked', { name: appKey.name }),
          severity: NotificationSeverity.SUCCESS,
        });
        focusNewKey.current = true;
      },
      onError: fail,
    });

  const confirming = dialog?.kind === 'regenerate' || dialog?.kind === 'revoke' ? dialog : null;
  const agentCount = confirming?.appKey.agents.length ?? 0;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto bg-surface-primary-alt px-3 py-4 text-text-primary">
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-lg font-semibold">{localize('com_ui_app_keys')}</h2>
        <Button ref={newKeyRef} size="sm" onClick={() => setDialog({ kind: 'new' })}>
          {localize('com_ui_app_keys_new')}
        </Button>
      </div>
      <p className="text-xs text-text-secondary">{localize('com_ui_app_keys_hint')}</p>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
        <label htmlFor="app-keys-window" className="text-xs font-semibold">
          {localize('com_ui_app_keys_window')}
        </label>
        <select
          id="app-keys-window"
          value={days}
          onChange={(event) => setDays(Number(event.target.value) as Window)}
          className={cn(
            'border-border-input min-h-8 rounded-md border bg-surface-primary px-2 text-sm',
            focusRing,
          )}
        >
          {WINDOWS.map((window) => (
            <option key={window} value={window}>
              {localize(`com_ui_app_keys_window_${window}`)}
            </option>
          ))}
        </select>
        {isAdmin && (
          <div className="ml-auto flex items-center gap-2">
            <label id="app-keys-all-label" htmlFor="app-keys-all" className="text-xs font-semibold">
              {localize('com_ui_app_keys_all_users')}
            </label>
            <Switch
              id="app-keys-all"
              aria-labelledby="app-keys-all-label"
              checked={allUsers}
              onCheckedChange={setAllUsers}
            />
          </div>
        )}
      </div>

      <p role="status" className="sr-only">
        {isFetching ? localize('com_ui_app_keys_loading') : ''}
      </p>
      {isLoading && (
        <div className="flex justify-center py-6" aria-hidden="true">
          <Spinner />
        </div>
      )}
      {error != null && (
        <p role="alert" className="text-sm text-text-secondary">
          {localize('com_ui_app_keys_load_error')}
        </p>
      )}

      {data != null && !usageAvailable && (
        <p className="text-xs text-text-secondary">{localize('com_ui_app_keys_usage_off')}</p>
      )}
      {data != null && usageAvailable && keys.length > 0 && (
        <h3 className="sr-only">{localize('com_ui_app_keys_totals')}</h3>
      )}
      {data != null && usageAvailable && keys.length > 0 && (
        <dl className="grid grid-cols-3 gap-2 rounded-lg border border-border-light bg-surface-primary p-2 text-center">
          {(
            [
              [formatTokens(totals.in), 'com_ui_app_keys_tokens_in'],
              [formatTokens(totals.out), 'com_ui_app_keys_tokens_out'],
              [totals.conversations.toLocaleString(), 'com_ui_app_keys_conversations'],
            ] as const
          ).map(([value, label]) => (
            <div key={label} className="flex flex-col-reverse">
              <dt className="text-xs text-text-secondary">{localize(label)}</dt>
              <dd className="text-base font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      )}

      {data != null && keys.length === 0 && (
        <p className="text-sm text-text-secondary">{localize('com_ui_app_keys_empty')}</p>
      )}
      {keys.length > 0 && (
        <ul className="flex flex-col gap-3">
          {keys.map((appKey) => (
            <li key={appKey.id}>
              <AppKeyCard
                appKey={appKey}
                isAdmin={isAdmin}
                usageAvailable={usageAvailable}
                onAction={onAction}
              />
            </li>
          ))}
        </ul>
      )}

      <AppKeyFormDialog
        open={dialog?.kind === 'new' || dialog?.kind === 'edit'}
        appKey={dialog?.kind === 'edit' ? dialog.appKey : undefined}
        defaultCap={defaultCap}
        onClose={close}
        onCreated={onCreated}
      />
      <AppKeySecretDialog
        secret={dialog?.kind === 'secret' ? dialog.secret : null}
        onClose={close}
        returnFocusRef={newKeyRef}
      />
      <AppKeyCapDialog
        appKey={dialog?.kind === 'cap' ? dialog.appKey : null}
        defaultCap={defaultCap}
        onClose={close}
      />

      <OGDialog open={confirming != null} onOpenChange={(next) => !next && close()}>
        <OGDialogContent
          className="w-11/12 max-w-md"
          onCloseAutoFocus={(event) => {
            if (focusNewKey.current) {
              focusNewKey.current = false;
              event.preventDefault();
              newKeyRef.current?.focus();
            }
          }}
        >
          <OGDialogTitle>
            {confirming == null
              ? ''
              : localize(
                  confirming.kind === 'regenerate'
                    ? 'com_ui_app_keys_regenerate_title'
                    : 'com_ui_app_keys_revoke_title',
                  { name: confirming.appKey.name },
                )}
          </OGDialogTitle>
          {confirming != null && (
            <div className="flex flex-col gap-3 text-sm text-text-primary">
              {confirming.kind === 'regenerate' ? (
                <>
                  <OGDialogDescription className="text-sm text-text-primary">
                    {localize(
                      agentCount === 1
                        ? 'com_ui_app_keys_regenerate_body_one'
                        : 'com_ui_app_keys_regenerate_body_other',
                      { count: agentCount },
                    )}
                  </OGDialogDescription>
                  <p className="text-text-secondary">
                    {localize('com_ui_app_keys_regenerate_hint')}
                  </p>
                </>
              ) : (
                <>
                  <OGDialogDescription className="text-sm text-text-primary">
                    {localize('com_ui_app_keys_revoke_body')}
                    {agentCount > 0 &&
                      ` ${localize(
                        agentCount === 1
                          ? 'com_ui_app_keys_revoke_agents_one'
                          : 'com_ui_app_keys_revoke_agents_other',
                        { count: agentCount },
                      )}`}
                  </OGDialogDescription>
                  <p className="text-text-secondary">{localize('com_ui_app_keys_revoke_hint')}</p>
                </>
              )}
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={close}>
                  {localize('com_ui_cancel')}
                </Button>
                {confirming.kind === 'regenerate' ? (
                  <Button
                    disabled={regenerate.isLoading}
                    onClick={() => confirmRegenerate(confirming.appKey)}
                  >
                    {localize('com_ui_app_keys_regenerate')}
                  </Button>
                ) : (
                  <Button
                    variant="destructive"
                    disabled={revoke.isLoading}
                    onClick={() => confirmRevoke(confirming.appKey)}
                  >
                    {localize('com_ui_app_keys_revoke_confirm')}
                  </Button>
                )}
              </div>
            </div>
          )}
        </OGDialogContent>
      </OGDialog>
    </div>
  );
}
