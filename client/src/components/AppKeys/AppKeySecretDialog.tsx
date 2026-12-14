import { useCallback, useEffect, useState } from 'react';
import copyToClipboard from 'copy-to-clipboard';
import { Bot, Link2 } from 'lucide-react';
import {
  Button,
  OGDialog,
  OGDialogTitle,
  OGDialogContent,
  OGDialogDescription,
  useToastContext,
} from '@librechat/client';
import type { TranslationKeys } from '~/hooks';
import { GUIDE_PATH, SKILL_PATH, focusRing } from './format';
import { cn } from '~/utils';
import { NotificationSeverity } from '~/common';
import { useLocalize } from '~/hooks';

export interface AppKeySecret {
  name: string;
  key: string;
  /** The key's Entra app id; `null` = an anyone key. */
  audience: string | null;
  /** A new secret for an existing key: the old one has stopped working. */
  regenerated: boolean;
}

/** What the app's server does with the key, for the key's kind of users. */
function quickstart(origin: string, key: string, illinois: boolean): string {
  const base = `${origin}/api/agents/v1`;
  const chat = illinois
    ? `POST ${base}/responses
X-GiesChat-User-Token: <the student's Illinois ID token>
{ "model": "agent_…", "input": "Hello!" }`
    : `POST ${base}/responses
{ "model": "agent_…", "input": "Hello!",
  "user": "<your app's ID for this user (optional)>" }`;
  return `Authorization: Bearer ${key}

POST ${base}/agents
{ "name": "FIN 300 Flashcards",
  "instructions": "Quiz one card at a time.",
  "model": "<a model from GET ${base}/models>" }
→ { "id": "agent_…" }

POST ${base}/files   (multipart: file, agent_id)

${chat}`;
}

/** Shown once, after New key or Regenerate: the secret, and how the app uses it. */
export default function AppKeySecretDialog({
  secret,
  onClose,
  returnFocusRef,
}: {
  secret: AppKeySecret | null;
  onClose: () => void;
  /** The control that opened this dialog is gone (it was in the form or confirm dialog). */
  returnFocusRef: React.RefObject<HTMLElement>;
}) {
  const localize = useLocalize();
  const { showToast } = useToastContext();
  const [skill, setSkill] = useState<string | null>(null);

  /** Fetched on open so Copy writes inside the click: Safari refuses a write that waits on the network. */
  const loadSkill = useCallback(
    () =>
      fetch(SKILL_PATH)
        .then((response) => (response.ok ? response.text() : Promise.reject(response.status)))
        .then(setSkill, () => undefined),
    [],
  );

  useEffect(() => {
    if (secret != null && skill == null) {
      void loadSkill();
    }
  }, [secret, skill, loadSkill]);

  const copy = (text: string, message: TranslationKeys = 'com_ui_admin_api_copied') => {
    const copied = copyToClipboard(text, { format: 'text/plain' });
    showToast({
      message: localize(copied ? message : 'com_ui_admin_api_copy_failed'),
      severity: copied ? NotificationSeverity.SUCCESS : NotificationSeverity.ERROR,
    });
  };

  const copySkill = () => {
    if (skill != null) {
      copy(skill, 'com_ui_admin_api_skill_copied');
      return;
    }
    showToast({
      message: localize('com_ui_admin_api_skill_error'),
      severity: NotificationSeverity.ERROR,
    });
    void loadSkill();
  };

  const snippet =
    secret == null ? '' : quickstart(window.location.origin, secret.key, secret.audience != null);

  return (
    <OGDialog open={secret != null} onOpenChange={(next) => !next && onClose()}>
      <OGDialogContent
        className="w-11/12 max-w-lg"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusRef.current?.focus();
        }}
      >
        <OGDialogTitle>{secret?.name ?? ''}</OGDialogTitle>
        {secret != null && (
          <div className="flex min-w-0 flex-col gap-3 text-sm text-text-primary">
            {secret.regenerated && (
              <p className="text-text-secondary">{localize('com_ui_app_keys_regenerated')}</p>
            )}
            <OGDialogDescription className="text-sm font-medium text-text-primary">
              {localize('com_ui_admin_api_created')}
            </OGDialogDescription>
            <pre className="whitespace-pre-wrap break-all rounded-md border border-border-light bg-surface-secondary p-3 font-mono text-xs">
              {secret.key}
            </pre>
            <Button variant="outline" onClick={() => copy(secret.key)}>
              {localize('com_ui_admin_api_copy_key')}
            </Button>
            <h3 id="app-key-quickstart" className="text-xs font-semibold">
              {localize('com_ui_app_keys_quickstart')}
            </h3>
            {/* Scrolls sideways, so it takes focus (2.1.1); the group role carries its name. */}
            <pre
              tabIndex={0}
              role="group"
              aria-labelledby="app-key-quickstart"
              className={cn(
                'max-h-60 overflow-auto rounded-md border border-border-light bg-surface-secondary p-3 font-mono text-xs',
                focusRing,
              )}
            >
              {snippet}
            </pre>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => copy(snippet)}>
                {localize('com_ui_app_keys_copy_quickstart')}
              </Button>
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
            </div>
            <div className="flex justify-end">
              <Button onClick={onClose}>{localize('com_ui_admin_api_done')}</Button>
            </div>
          </div>
        )}
      </OGDialogContent>
    </OGDialog>
  );
}
