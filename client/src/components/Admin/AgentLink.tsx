import { useId } from 'react';
import copyToClipboard from 'copy-to-clipboard';
import { Copy, ExternalLink } from 'lucide-react';
import { useToastContext } from '@librechat/client';
import type { MouseEvent } from 'react';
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
        {localize('com_ui_admin_agent_link_hint')}
      </p>
    </div>
  );
}
