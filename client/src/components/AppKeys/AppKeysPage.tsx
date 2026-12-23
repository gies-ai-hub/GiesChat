import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Plus, Shield } from 'lucide-react';
import {
  Button,
  Spinner,
  Dropdown,
  OGDialog,
  OGDialogTitle,
  OGDialogContent,
  OGDialogDescription,
  buttonVariants,
  useToastContext,
} from '@librechat/client';
import type { Option } from '@librechat/client';
import type { AppKey, AppKeysParams, AppKeySecretResponse } from 'librechat-data-provider';
import type { AppKeySecret } from './AppKeySecretDialog';
import type { AppKeyAction } from './parts';
import {
  useAppKeysQuery,
  useRevokeAppKeyMutation,
  useRegenerateAppKeyMutation,
} from '~/data-provider';
import { StatTile, isPaused } from './parts';
import AppKeySecretDialog from './AppKeySecretDialog';
import AppKeyFormDialog from './AppKeyFormDialog';
import AppKeyCapDialog from './AppKeyCapDialog';
import { GUIDE_PATH, formatTokens } from './format';
import { NotificationSeverity } from '~/common';
import AppKeyDetail from './AppKeyDetail';
import AppKeyTable from './AppKeyTable';
import { useDocumentTitle, useLocalize } from '~/hooks';
import { cn } from '~/utils';

type Window = NonNullable<AppKeysParams['days']>;
type View = AppKeysParams['view'];
const WINDOWS: Window[] = [7, 30, 90];
const PANEL_ID = 'app-keys-view-panel';

type Dialog =
  | { kind: 'new' }
  | { kind: AppKeyAction; appKey: AppKey }
  | { kind: 'secret'; secret: AppKeySecret };

/** My keys / All users, as the Agent dashboard's view tabs; admins only. */
function ViewTabs({ view, onChange }: { view: View; onChange: (view: View) => void }) {
  const localize = useLocalize();
  const tabs: { view: View; id: string; label: string }[] = [
    { view: undefined, id: 'app-keys-view-mine', label: localize('com_ui_app_keys_view_mine') },
    { view: 'admin', id: 'app-keys-view-all', label: localize('com_ui_app_keys_all_users') },
  ];
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  return (
    <div
      role="tablist"
      aria-label={localize('com_ui_app_keys_view_tabs')}
      className="mb-6 flex gap-1 border-b border-border-light"
    >
      {tabs.map((tab, index) => {
        const selected = tab.view === view;
        return (
          <button
            key={tab.id}
            ref={(node) => {
              refs.current[index] = node;
            }}
            id={tab.id}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={PANEL_ID}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.view)}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') {
                return;
              }
              event.preventDefault();
              const next = (index + 1) % tabs.length;
              refs.current[next]?.focus();
              onChange(tabs[next].view);
            }}
            className={cn(
              '-mb-px inline-flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring-primary',
              selected
                ? 'border-[#d94f04] text-text-primary dark:border-[#ff5f05]'
                : 'border-transparent text-text-secondary hover:text-text-primary',
            )}
          >
            {tab.view === 'admin' && <Shield className="size-4" aria-hidden="true" />}
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The API keys page, laid out like the Agent dashboard: one key per app, its usage and daily
 * cap, and the agents the app made through it. Admins also see everyone's keys.
 */
export default function AppKeysPage() {
  const localize = useLocalize();
  useDocumentTitle(`${localize('com_ui_app_keys')} | GiesChat`);
  const { showToast } = useToastContext();
  const [days, setDays] = useState<Window>(30);
  const [view, setView] = useState<View>(undefined);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const newKeyRef = useRef<HTMLButtonElement>(null);
  const keysHeadingRef = useRef<HTMLHeadingElement>(null);
  /** A revoked key's row is gone, so its dialog hands focus to New key instead. */
  const focusNewKey = useRef(false);
  const focusList = useRef(false);
  const { data, isLoading, isFetching, error } = useAppKeysQuery(view ? { days, view } : { days });
  const regenerate = useRegenerateAppKeyMutation();
  const revoke = useRevokeAppKeyMutation();

  const keys = useMemo(() => data?.keys ?? [], [data]);
  const isAdmin = data?.isAdmin === true;
  const usageAvailable = data?.usageAvailable !== false;
  const defaultCap = data?.defaultDailyTokenCap ?? 0;
  const selected = keys.find((appKey) => appKey.id === selectedId) ?? null;
  const all = view === 'admin';

  useEffect(() => {
    if (selected == null && focusList.current) {
      focusList.current = false;
      keysHeadingRef.current?.focus();
    }
  }, [selected]);

  const dayOptions = useMemo<Option[]>(
    () =>
      WINDOWS.map((window) => ({
        value: String(window),
        label: localize('com_ui_admin_last_days', { count: window }),
      })),
    [localize],
  );

  const totals = keys.reduce(
    (sum, appKey) => ({
      in: sum.in + appKey.tokensIn,
      out: sum.out + appKey.tokensOut,
      conversations: sum.conversations + appKey.conversations,
      users: sum.users + appKey.users,
      paused: sum.paused + (isPaused(appKey) ? 1 : 0),
    }),
    { in: 0, out: 0, conversations: 0, users: 0, paused: 0 },
  );

  const close = () => setDialog(null);
  const fail = () =>
    showToast({ message: localize('com_ui_app_keys_error'), severity: NotificationSeverity.ERROR });
  const onAction = (kind: AppKeyAction, appKey: AppKey) => setDialog({ kind, appKey });
  const back = () => {
    focusList.current = true;
    setSelectedId(null);
  };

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
        setSelectedId(null);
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
    <main className="h-full w-full overflow-y-auto text-text-primary">
      <div className="mx-auto w-full max-w-5xl px-4 py-8">
        <header className="mb-6">
          <h1 className="text-2xl font-semibold text-text-primary">
            {localize('com_ui_app_keys')}
          </h1>
          <p className="mt-1 text-text-secondary">{localize('com_ui_app_keys_description')}</p>
        </header>

        {isAdmin && (
          <ViewTabs
            view={view}
            onChange={(next) => {
              setView(next);
              setSelectedId(null);
            }}
          />
        )}

        <div
          id={PANEL_ID}
          {...(isAdmin
            ? {
                role: 'tabpanel',
                'aria-labelledby': all ? 'app-keys-view-all' : 'app-keys-view-mine',
              }
            : {})}
        >
          <section
            className="mb-6 flex flex-wrap items-center gap-3"
            aria-label={localize('com_ui_admin_filters')}
          >
            <Dropdown
              value={String(days)}
              options={dayOptions}
              onChange={(value) => setDays(Number(value) as Window)}
              ariaLabel={localize('com_ui_admin_time_window')}
              testId="app-keys-days-select"
            />
            <div className="ml-auto flex items-center gap-2">
              <a
                href={GUIDE_PATH}
                target="_blank"
                rel="noreferrer"
                className={buttonVariants({ variant: 'outline' })}
              >
                <BookOpen className="size-4" aria-hidden="true" />
                {localize('com_ui_app_keys_guide')}
                <span className="sr-only"> {localize('com_ui_canvas_new_tab')}</span>
              </a>
              <Button ref={newKeyRef} variant="submit" onClick={() => setDialog({ kind: 'new' })}>
                <Plus className="size-4" aria-hidden="true" />
                {localize('com_ui_app_keys_new')}
              </Button>
            </div>
          </section>

          <p role="status" className="sr-only">
            {isFetching ? localize('com_ui_app_keys_loading') : ''}
          </p>
          {isLoading && (
            <div className="flex justify-center py-10" aria-hidden="true">
              <Spinner />
            </div>
          )}
          {error != null && (
            <p role="alert" className="mb-4 text-sm text-text-secondary">
              {localize('com_ui_app_keys_load_error')}
            </p>
          )}

          {data != null && selected != null && (
            <AppKeyDetail
              appKey={selected}
              days={days}
              isAdmin={isAdmin}
              usageAvailable={usageAvailable}
              onBack={back}
              onAction={onAction}
            />
          )}

          {data != null && selected == null && (
            <>
              {!usageAvailable && (
                <p className="mb-6 text-sm text-text-secondary">
                  {localize('com_ui_app_keys_usage_off')}
                </p>
              )}
              {usageAvailable && keys.length > 0 && (
                <section aria-labelledby="app-keys-usage-heading" className="mb-8">
                  <h2
                    id="app-keys-usage-heading"
                    className="mb-3 text-lg font-medium text-text-primary"
                  >
                    {localize('com_ui_app_keys_usage_heading')}
                  </h2>
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    <StatTile
                      label={localize('com_ui_app_keys_tile_tokens_in')}
                      value={formatTokens(totals.in)}
                      sub={localize('com_ui_app_keys_tile_out', { out: formatTokens(totals.out) })}
                    />
                    <StatTile
                      label={localize('com_ui_app_keys_tile_conversations')}
                      value={totals.conversations.toLocaleString()}
                      sub={localize(
                        keys.length === 1
                          ? 'com_ui_app_keys_tile_apps_one'
                          : 'com_ui_app_keys_tile_apps_other',
                        { count: keys.length },
                      )}
                    />
                    <StatTile
                      label={localize('com_ui_app_keys_tile_users')}
                      value={totals.users.toLocaleString()}
                      sub={localize('com_ui_app_keys_tile_users_sub')}
                    />
                    <StatTile
                      label={localize('com_ui_app_keys_tile_paused')}
                      value={String(totals.paused)}
                      sub={localize('com_ui_app_keys_tile_paused_sub')}
                    />
                  </div>
                </section>
              )}

              <section aria-labelledby="app-keys-heading">
                <h2
                  id="app-keys-heading"
                  ref={keysHeadingRef}
                  tabIndex={-1}
                  className="text-lg font-medium text-text-primary"
                >
                  {localize(all ? 'com_ui_app_keys_heading_all' : 'com_ui_app_keys_heading_mine')}
                </h2>
                <p className="mb-3 text-sm text-text-secondary">
                  {localize('com_ui_app_keys_hint')}
                </p>
                {keys.length === 0 ? (
                  <p className="text-sm text-text-secondary">{localize('com_ui_app_keys_empty')}</p>
                ) : (
                  <AppKeyTable
                    keys={keys}
                    all={all}
                    isAdmin={isAdmin}
                    usageAvailable={usageAvailable}
                    onSelect={(appKey) => setSelectedId(appKey.id)}
                    onAction={onAction}
                  />
                )}
              </section>
            </>
          )}
        </div>
      </div>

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
    </main>
  );
}
