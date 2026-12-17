import { useRef, useState, useMemo, useEffect, useCallback } from 'react';
import copyToClipboard from 'copy-to-clipboard';
import { Link } from 'react-router-dom';
import { X, Bot, Check, Link2, Download } from 'lucide-react';
import {
  Button,
  OGDialog,
  OGDialogTitle,
  OGDialogContent,
  useToastContext,
} from '@librechat/client';
import type {
  AdminAgentUsage,
  AdminAgentApiKey,
  AdminDashboardView,
  AdminApiKeyCreateResponse,
} from 'librechat-data-provider';
import type { TranslationKeys } from '~/hooks';
import {
  useAdminApiKeysQuery,
  useCreateAdminApiKeyMutation,
  useRevokeAdminApiKeyMutation,
} from '~/data-provider';
import {
  NAME_MAX,
  GUIDE_PATH,
  SKILL_PATH,
  focusRing,
  fieldClass,
} from '~/components/AppKeys/format';
import { NotificationSeverity } from '~/common';
import { useLiveAnnouncer } from '~/Providers';
import { formatLastActivity } from './activity';
import { useLocalize } from '~/hooks';
import { cn } from '~/utils';

interface ApiAccessDialogProps {
  agent: AdminAgentUsage | null;
  /** `admin` reads every owner's keys, so another owner's agent shows its own. */
  view?: AdminDashboardView;
  onOpenChange: (open: boolean) => void;
}

/** The skill fills in the agent's id where the public docs page shows this placeholder. */
const SKILL_AGENT_ID = 'agent_YOUR_AGENT_ID';
const APP_KEYS_PATH = '/api-keys';

const CAN: TranslationKeys[] = [
  'com_ui_admin_api_can_prompt',
  'com_ui_admin_api_can_documents',
  'com_ui_admin_api_can_analytics',
  'com_ui_admin_api_can_transcripts',
];
const CANNOT: TranslationKeys[] = [
  'com_ui_admin_api_cannot_chat',
  'com_ui_admin_api_cannot_delete',
];

const snippetFor = (key: string, agentId: string) => `import requests

BASE = "${window.location.origin}/api/agents/v1"
AGENT = "${agentId}"
H = {"Authorization": "Bearer ${key}"}

# Change the prompt
requests.patch(f"{BASE}/agents/{AGENT}", headers=H,
               json={"instructions": open("prompt.md").read()})

# Add a document
requests.post(f"{BASE}/files", headers=H, data={"agent_id": AGENT},
              files={"file": open("week3-reading.pdf", "rb")})

# Last 7 days of analytics
print(requests.get(f"{BASE}/agents/{AGENT}/analytics",
                   headers=H, params={"days": 7}).json())`;

const revokeId = (keyId: string) => `api-key-revoke-${keyId}`;
const keepId = (keyId: string) => `api-key-keep-${keyId}`;
const byId = (id: string) => document.getElementById(id);

/** One agent's management keys: list, mint (shown once), revoke. Same dialog shape as Embed. */
export default function ApiAccessDialog({ agent, view, onOpenChange }: ApiAccessDialogProps) {
  const localize = useLocalize();
  const { showToast } = useToastContext();
  const { announcePolite } = useLiveAnnouncer();
  const { data, error } = useAdminApiKeysQuery(view, { enabled: agent != null });
  const create = useCreateAdminApiKeyMutation();
  const revoke = useRevokeAdminApiKeyMutation();

  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState(false);
  const [created, setCreated] = useState<AdminApiKeyCreateResponse | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [skill, setSkill] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const newKeyRef = useRef<HTMLButtonElement>(null);
  const createdTitleRef = useRef<HTMLHeadingElement>(null);
  /**
   * Where focus goes once the view that held it is replaced. Kept until its target has
   * rendered: a mutation can commit a render before the state its callback set.
   */
  const focusAfter = useRef<(() => HTMLElement | null | undefined) | null>(null);

  useEffect(() => {
    setAdding(false);
    setName('');
    setNameError(false);
    setCreated(null);
    setConfirming(null);
  }, [agent]);

  useEffect(() => {
    const target = focusAfter.current?.();
    if (target != null) {
      focusAfter.current = null;
      target.focus();
    }
  });

  /**
   * Fetched when the dialog opens so Copy can write to the clipboard inside the click:
   * Safari refuses a clipboard write that waits on a network request.
   */
  const loadSkill = useCallback(
    () =>
      fetch(SKILL_PATH)
        .then((response) => (response.ok ? response.text() : Promise.reject(response.status)))
        .then(setSkill, () => undefined),
    [],
  );

  useEffect(() => {
    if (agent != null && skill == null) {
      void loadSkill();
    }
  }, [agent, skill, loadSkill]);

  const keys = useMemo(
    () => (data?.keys ?? []).filter((key) => key.agentId === agent?.agent_id),
    [data, agent],
  );

  const fail = () =>
    showToast({
      message: localize('com_ui_admin_api_error'),
      severity: NotificationSeverity.ERROR,
    });

  /** `copy-to-clipboard` also works where `navigator.clipboard` is blocked, e.g. inside a frame. */
  const copy = (text: string, message: TranslationKeys = 'com_ui_admin_api_copied') => {
    const copied = copyToClipboard(text, { format: 'text/plain' });
    showToast({
      message: localize(copied ? message : 'com_ui_admin_api_copy_failed'),
      severity: copied ? NotificationSeverity.SUCCESS : NotificationSeverity.ERROR,
    });
  };

  const agentSkill = (): string | null => {
    if (skill != null && agent != null) {
      return skill.replaceAll(SKILL_AGENT_ID, agent.agent_id);
    }
    showToast({
      message: localize('com_ui_admin_api_skill_error'),
      severity: NotificationSeverity.ERROR,
    });
    void loadSkill();
    return null;
  };

  const copySkill = () => {
    const text = agentSkill();
    if (text != null) {
      copy(text, 'com_ui_admin_api_skill_copied');
    }
  };

  const downloadSkill = () => {
    const text = agentSkill();
    if (text == null) {
      return;
    }
    const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'SKILL.md';
    link.click();
    URL.revokeObjectURL(url);
  };

  const closeForm = () => {
    setAdding(false);
    setName('');
    setNameError(false);
  };

  const cancel = () => {
    closeForm();
    focusAfter.current = () => newKeyRef.current;
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (agent == null) {
      return;
    }
    const trimmed = name.trim();
    if (trimmed === '' || trimmed.length > NAME_MAX) {
      setNameError(true);
      nameRef.current?.focus();
      return;
    }
    create.mutate(
      { agentId: agent.agent_id, name: trimmed },
      {
        onSuccess: (result) => {
          setCreated(result);
          closeForm();
          focusAfter.current = () => createdTitleRef.current;
        },
        onError: fail,
      },
    );
  };

  const done = () => {
    const id = created?.apiKey.id;
    setCreated(null);
    focusAfter.current = () => (id != null ? byId(revokeId(id)) : null) ?? newKeyRef.current;
  };

  const keepKey = (key: AdminAgentApiKey) => {
    setConfirming(null);
    focusAfter.current = () => byId(revokeId(key.id));
  };

  const revokeKey = (key: AdminAgentApiKey) => {
    const index = keys.findIndex((entry) => entry.id === key.id);
    const neighbour = keys[index + 1] ?? keys[index - 1];
    revoke.mutate(key.id, {
      onSuccess: () => {
        setConfirming(null);
        announcePolite({
          message: localize('com_ui_admin_api_revoked', { name: key.name }),
          isStatus: true,
        });
        focusAfter.current = () =>
          (neighbour != null ? byId(revokeId(neighbour.id)) : null) ?? newKeyRef.current;
      },
      onError: fail,
    });
  };

  const snippet = created != null && agent != null ? snippetFor(created.key, agent.agent_id) : '';
  const listClass = 'mt-1.5 flex flex-col gap-1 text-xs';

  return (
    <OGDialog open={agent != null} onOpenChange={onOpenChange}>
      <OGDialogContent className="w-11/12 max-w-lg">
        <OGDialogTitle>
          {localize('com_ui_admin_api_title', { name: agent?.name ?? '' })}
        </OGDialogTitle>
        <div className="flex min-w-0 flex-col gap-4 text-sm text-text-primary">
          <p className="text-text-secondary">{localize('com_ui_admin_api_intro')}</p>
          <div className="grid gap-3 sm:grid-cols-[1.4fr_1fr]">
            <section aria-labelledby="api-key-can">
              <h3 id="api-key-can" className="text-xs font-semibold">
                {localize('com_ui_admin_api_can')}
              </h3>
              <ul className={listClass}>
                {CAN.map((item) => (
                  <li key={item} className="flex items-start gap-1.5">
                    <Check
                      className="mt-0.5 size-3.5 shrink-0 text-green-700 dark:text-green-400"
                      aria-hidden="true"
                    />
                    {localize(item)}
                  </li>
                ))}
              </ul>
            </section>
            <section aria-labelledby="api-key-cannot">
              <h3 id="api-key-cannot" className="text-xs font-semibold">
                {localize('com_ui_admin_api_cannot')}
              </h3>
              <ul className={listClass}>
                {CANNOT.map((item) => (
                  <li key={item} className="flex items-start gap-1.5">
                    <X
                      className="mt-0.5 size-3.5 shrink-0 text-red-700 dark:text-red-400"
                      aria-hidden="true"
                    />
                    {localize(item)}
                  </li>
                ))}
              </ul>
            </section>
          </div>
          <p className="text-xs text-text-secondary">
            {localize('com_ui_admin_api_app_hint')}{' '}
            <Link
              to={APP_KEYS_PATH}
              className="text-text-primary underline underline-offset-2"
              onClick={() => onOpenChange(false)}
            >
              {localize('com_ui_admin_api_app_link')}
            </Link>
            .
          </p>

          <section
            aria-labelledby="api-handoff-title"
            className="rounded-lg border border-border-light bg-surface-secondary-alt p-3"
          >
            <h3 id="api-handoff-title" className="text-xs font-semibold">
              {localize('com_ui_admin_api_handoff_title')}
            </h3>
            <p className="mt-1 text-xs text-text-secondary">
              {localize('com_ui_admin_api_handoff_hint')}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => copy(`${window.location.origin}${GUIDE_PATH}`)}
              >
                <Link2 className="size-4" aria-hidden="true" />
                {localize('com_ui_admin_api_copy_guide')}
              </Button>
              <Button size="sm" variant="outline" className="gap-1.5" onClick={copySkill}>
                <Bot className="size-4" aria-hidden="true" />
                {localize('com_ui_admin_api_copy_skill')}
              </Button>
              <Button size="sm" variant="outline" className="gap-1.5" onClick={downloadSkill}>
                <Download className="size-4" aria-hidden="true" />
                {localize('com_ui_admin_api_download_skill')}
              </Button>
            </div>
          </section>

          {created != null ? (
            <div className="flex flex-col gap-3">
              <h3
                ref={createdTitleRef}
                tabIndex={-1}
                aria-describedby="api-key-created-warning"
                className="font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring-primary"
              >
                {localize('com_ui_admin_api_created_title', { name: created.apiKey.name })}
              </h3>
              <p id="api-key-created-warning" className="font-medium">
                {localize('com_ui_admin_api_created')}
              </p>
              <pre className="whitespace-pre-wrap break-all rounded-md border border-border-light bg-surface-secondary p-3 font-mono text-xs">
                {created.key}
              </pre>
              <Button variant="outline" onClick={() => copy(created.key)}>
                {localize('com_ui_admin_api_copy_key')}
              </Button>
              <h3 id="api-key-quickstart" className="text-xs font-semibold">
                {localize('com_ui_admin_api_quickstart')}
              </h3>
              <pre
                role="region"
                tabIndex={0}
                aria-labelledby="api-key-quickstart"
                className={cn(
                  'overflow-x-auto rounded-md border border-border-light bg-surface-secondary p-3 font-mono text-xs',
                  focusRing,
                )}
              >
                {snippet}
              </pre>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => copy(snippet)}>
                  {localize('com_ui_admin_api_copy_snippet')}
                </Button>
                <Button onClick={done}>{localize('com_ui_admin_api_done')}</Button>
              </div>
            </div>
          ) : (
            <>
              <div>
                <h3 id="api-keys-title" className="text-xs font-semibold">
                  {localize('com_ui_admin_api_keys')}
                </h3>
                {error != null && (
                  <p role="alert" className="mt-1.5 text-text-secondary">
                    {localize('com_ui_admin_api_list_error')}
                  </p>
                )}
                {error == null && keys.length === 0 && (
                  <p className="mt-1.5 text-text-secondary">{localize('com_ui_admin_api_empty')}</p>
                )}
                {keys.length > 0 && (
                  <ul
                    aria-labelledby="api-keys-title"
                    className="mt-1.5 flex flex-col divide-y divide-border-light rounded-lg border border-border-light"
                  >
                    {keys.map((key) =>
                      confirming === key.id ? (
                        <li key={key.id} className="flex flex-col gap-2 p-3">
                          <p>{localize('com_ui_admin_api_revoke_confirm', { name: key.name })}</p>
                          <div className="flex justify-end gap-2">
                            <Button
                              id={keepId(key.id)}
                              size="sm"
                              variant="outline"
                              onClick={() => keepKey(key)}
                            >
                              {localize('com_ui_admin_api_keep')}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              className="text-red-700 dark:text-red-400"
                              disabled={revoke.isLoading}
                              onClick={() => revokeKey(key)}
                            >
                              {localize('com_ui_admin_api_revoke_key_confirm')}
                            </Button>
                          </div>
                        </li>
                      ) : (
                        <li key={key.id} className="flex items-center gap-3 p-3">
                          <div className="min-w-0 flex-1">
                            <p className="flex flex-wrap items-center gap-1.5 font-medium">
                              <span className="truncate">{key.name}</span>
                              <span
                                className={cn(
                                  'rounded-full border px-2 text-[11px] font-semibold',
                                  key.kind === 'manage'
                                    ? 'border-border-light bg-surface-secondary-alt text-text-primary'
                                    : 'border-amber-500 bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
                                )}
                              >
                                {localize(
                                  key.kind === 'manage'
                                    ? 'com_ui_admin_api_kind_manage'
                                    : 'com_ui_admin_api_kind_site',
                                )}
                              </span>
                            </p>
                            <p className="text-xs text-text-secondary">
                              <span className="font-mono">{key.keyPrefix}…</span>
                              {' · '}
                              {key.lastUsedAt
                                ? localize('com_ui_admin_api_last_used', {
                                    date: formatLastActivity(key.lastUsedAt) ?? '',
                                  })
                                : localize('com_ui_admin_api_never_used')}
                              {' · '}
                              {localize('com_ui_admin_api_requests', { count: key.requestCount })}
                            </p>
                            {key.kind === 'site' && (
                              <p className="text-xs text-text-secondary">
                                {localize('com_ui_admin_api_site_note')}
                              </p>
                            )}
                          </div>
                          <Button
                            id={revokeId(key.id)}
                            variant="outline"
                            size="sm"
                            className="text-red-700 dark:text-red-400"
                            aria-label={localize('com_ui_admin_api_revoke_key', { name: key.name })}
                            onClick={() => {
                              setConfirming(key.id);
                              focusAfter.current = () => byId(keepId(key.id));
                            }}
                          >
                            {localize('com_ui_admin_api_revoke')}
                          </Button>
                        </li>
                      ),
                    )}
                  </ul>
                )}
              </div>

              {adding ? (
                <form
                  className="flex flex-col gap-3 rounded-lg border border-border-light p-3"
                  onSubmit={submit}
                  noValidate
                >
                  <div>
                    <label htmlFor="api-key-name" className="text-xs font-semibold">
                      {localize('com_ui_admin_api_name_required')}
                    </label>
                    <input
                      ref={nameRef}
                      id="api-key-name"
                      value={name}
                      required
                      onChange={(event) => {
                        setName(event.target.value);
                        if (event.target.value.trim() !== '') {
                          setNameError(false);
                        }
                      }}
                      aria-invalid={nameError}
                      aria-describedby="api-key-name-error api-key-name-hint"
                      className={fieldClass}
                    />
                    <p
                      id="api-key-name-error"
                      aria-live="assertive"
                      className="mt-1 text-xs text-red-700 empty:hidden dark:text-red-400"
                    >
                      {nameError ? localize('com_ui_admin_api_name_error') : ''}
                    </p>
                    <p id="api-key-name-hint" className="mt-1 text-xs text-text-secondary">
                      {localize('com_ui_admin_api_name_hint')}
                    </p>
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={cancel}
                      disabled={create.isLoading}
                    >
                      {localize('com_ui_cancel')}
                    </Button>
                    <Button type="submit" disabled={create.isLoading}>
                      {localize('com_ui_admin_api_create')}
                    </Button>
                  </div>
                </form>
              ) : (
                <div className="flex justify-end">
                  <Button
                    ref={newKeyRef}
                    onClick={() => {
                      setAdding(true);
                      focusAfter.current = () => nameRef.current;
                    }}
                  >
                    {localize('com_ui_admin_api_new')}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </OGDialogContent>
    </OGDialog>
  );
}
