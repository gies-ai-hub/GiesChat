import { useId, useRef, useState } from 'react';
import copyToClipboard from 'copy-to-clipboard';
import { Copy, ExternalLink } from 'lucide-react';
import {
  Switch,
  Button,
  OGDialog,
  OGDialogClose,
  OGDialogTitle,
  OGDialogHeader,
  OGDialogFooter,
  OGDialogContent,
  OGDialogDescription,
  useToastContext,
} from '@librechat/client';
import type { MouseEvent } from 'react';
import type { AgentLinkAccess } from '~/data-provider/AgentLinks';
import { useAgentLinkAccessQuery, useSetAgentLinkAccessMutation } from '~/data-provider/AgentLinks';
import { NotificationSeverity } from '~/common';
import { useLocalize } from '~/hooks';

interface AgentLinkProps {
  agentId: string;
  name: string;
  /** Runs before the chat opens, e.g. an admin's viewer grant on someone else's agent. */
  prepareOpen?: () => Promise<unknown>;
}

/** The agent's chat link, the same one the marketplace copies, to open or paste to students. */
export default function AgentLink({ agentId, name, prepareOpen }: AgentLinkProps) {
  const id = useId();
  const localize = useLocalize();
  const { showToast } = useToastContext();
  const url = `${window.location.origin}/c/new?agent_id=${encodeURIComponent(agentId)}`;
  const { data: access } = useAgentLinkAccessQuery(agentId);

  /** `copy-to-clipboard` also works where `navigator.clipboard` is blocked, e.g. inside a frame. */
  const copy = () => {
    const copied = copyToClipboard(url, { format: 'text/plain' });
    showToast({
      message: localize(
        copied ? 'com_ui_admin_agent_link_copied' : 'com_ui_admin_agent_link_copy_failed',
      ),
      severity: copied ? NotificationSeverity.SUCCESS : NotificationSeverity.ERROR,
    });
  };

  /** The tab opens on the click itself, which browsers allow, and follows once access is ready. */
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    if (prepareOpen == null) {
      return;
    }
    event.preventDefault();
    const tab = window.open('', '_blank');
    prepareOpen().then(
      () => {
        if (tab == null) {
          window.open(url, '_blank', 'noopener');
          return;
        }
        tab.location.href = url;
      },
      () => {
        tab?.close();
        showToast({
          message: localize('com_ui_admin_open_chat_error'),
          severity: NotificationSeverity.ERROR,
        });
      },
    );
  };

  return (
    <div className="mx-3 mb-1 flex min-w-0 flex-col gap-2 rounded-xl border border-border-light p-3 [contain:inline-size]">
      <label
        htmlFor={`${id}-url`}
        className="text-[11px] font-medium uppercase tracking-wide text-text-secondary"
      >
        {localize('com_ui_admin_agent_link')}
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id={`${id}-url`}
          readOnly
          value={url}
          onClick={(event) => event.currentTarget.select()}
          aria-describedby={`${id}-hint`}
          className="min-w-0 flex-1 rounded-lg border border-border-light bg-surface-primary px-3 py-2 font-mono text-xs text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring-primary"
        />
        <button
          type="button"
          onClick={copy}
          className="btn btn-primary flex h-9 items-center gap-1.5 px-3 text-sm"
        >
          <Copy className="size-4" aria-hidden="true" />
          {localize('com_ui_admin_agent_link_copy')}
        </button>
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={open}
          aria-label={localize('com_ui_admin_agent_link_open_label', { name })}
          className="btn btn-neutral flex h-9 items-center gap-1.5 px-3 text-sm"
        >
          <ExternalLink className="size-4" aria-hidden="true" />
          {localize('com_ui_admin_agent_link_open')}
        </a>
      </div>
      <p id={`${id}-hint`} className="text-xs text-text-secondary">
        {localize(
          access?.enabled === true
            ? 'com_ui_admin_agent_link_hint_on'
            : 'com_ui_admin_agent_link_hint',
        )}
      </p>
      {access != null && <LinkAccessSwitch agentId={agentId} access={access} />}
    </div>
  );
}

/**
 * "Anyone with the link can chat". Turning it off removes the students who joined through the
 * link, so when any have, it asks first and says how many.
 */
function LinkAccessSwitch({ agentId, access }: { agentId: string; access: AgentLinkAccess }) {
  const id = useId();
  const localize = useLocalize();
  const { showToast } = useToastContext();
  const switchRef = useRef<HTMLButtonElement>(null);
  const [confirming, setConfirming] = useState(false);
  const setAccess = useSetAgentLinkAccessMutation(agentId);

  const save = (enabled: boolean) =>
    setAccess.mutate(enabled, {
      onSuccess: () => setConfirming(false),
      onError: () =>
        showToast({
          message: localize('com_ui_admin_link_access_error'),
          severity: NotificationSeverity.ERROR,
        }),
    });

  /** Stays open until the save ends, so focus can go back to the switch afterwards. */
  const onConfirmOff = () => {
    if (!setAccess.isLoading) {
      save(false);
    }
  };

  /** Not `disabled` while saving: a disabled switch drops focus, and the user loses their place. */
  const onCheckedChange = (enabled: boolean) => {
    if (setAccess.isLoading) {
      return;
    }
    if (!enabled && access.joinedCount > 0) {
      setConfirming(true);
      return;
    }
    save(enabled);
  };

  return (
    <div className="flex items-start gap-3 border-t border-border-light pt-3">
      <Switch
        id={`${id}-switch`}
        ref={switchRef}
        checked={access.enabled}
        onCheckedChange={onCheckedChange}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-help`}
        aria-disabled={setAccess.isLoading || undefined}
        className="mt-0.5 aria-disabled:opacity-50"
      />
      <div className="min-w-0">
        <label
          id={`${id}-label`}
          htmlFor={`${id}-switch`}
          className="text-sm font-medium text-text-primary"
        >
          {localize('com_ui_admin_link_access_label')}
        </label>
        <p id={`${id}-help`} className="text-xs text-text-secondary">
          {access.enabled
            ? localize(
                access.joinedCount === 1
                  ? 'com_ui_admin_link_access_on_one'
                  : 'com_ui_admin_link_access_on_other',
                { count: access.joinedCount },
              )
            : localize('com_ui_admin_link_access_off')}
        </p>
      </div>
      {/* Not OGDialogTemplate: its confirm button closes the dialog before the save ends. */}
      <OGDialog
        open={confirming}
        onOpenChange={(open) => !setAccess.isLoading && setConfirming(open)}
      >
        <OGDialogContent
          role="alertdialog"
          showCloseButton={false}
          className="w-11/12 max-w-[450px] border-none bg-background text-foreground"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            switchRef.current?.focus();
          }}
        >
          <OGDialogHeader>
            <OGDialogTitle>{localize('com_ui_admin_link_access_off_title')}</OGDialogTitle>
            <OGDialogDescription className="text-left text-sm text-text-primary">
              {localize(
                access.joinedCount === 1
                  ? 'com_ui_admin_link_access_off_body_one'
                  : 'com_ui_admin_link_access_off_body_other',
                { count: access.joinedCount },
              )}
            </OGDialogDescription>
          </OGDialogHeader>
          <OGDialogFooter>
            <OGDialogClose asChild>
              <Button variant="outline">{localize('com_ui_cancel')}</Button>
            </OGDialogClose>
            <button
              type="button"
              onClick={() => onConfirmOff()}
              aria-disabled={setAccess.isLoading || undefined}
              className="flex h-10 items-center justify-center rounded-lg bg-surface-destructive px-4 py-2 text-sm text-white transition-colors hover:bg-surface-destructive-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-80 max-sm:order-first max-sm:w-full sm:order-none"
            >
              {localize(
                setAccess.isLoading
                  ? 'com_ui_admin_link_access_turning_off'
                  : 'com_ui_admin_link_access_turn_off',
              )}
            </button>
          </OGDialogFooter>
        </OGDialogContent>
      </OGDialog>
    </div>
  );
}
