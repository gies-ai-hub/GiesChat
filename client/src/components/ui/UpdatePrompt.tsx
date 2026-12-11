import { useEffect, useId, useState } from 'react';
import { Button } from '@librechat/client';
import { useLiveAnnouncer } from '~/Providers';
import { useLocalize } from '~/hooks';

const CHECK_EVERY_MS = 10 * 60 * 1000;
const ENTRY_SCRIPT = 'script[type="module"][src]';

/** The build's entry script; its name carries the build hash, so it changes with every deploy. */
export const entryScript = (doc: Document): string | null =>
  doc.querySelector(ENTRY_SCRIPT)?.getAttribute('src') ?? null;

async function isOutdated(current: string): Promise<boolean> {
  const response = await fetch('index.html', { cache: 'no-store' });
  if (!response.ok) {
    return false;
  }
  const html = await response.text();
  const latest = entryScript(new DOMParser().parseFromString(html, 'text/html'));
  return latest !== null && latest !== current;
}

/**
 * Asks an open page to reload once a newer build is deployed. Checks only while the page is
 * visible, at most every 10 minutes; never reloads on its own and never takes focus.
 */
export default function UpdatePrompt() {
  const localize = useLocalize();
  const { announcePolite } = useLiveAnnouncer();
  const [open, setOpen] = useState(false);
  const titleId = useId();

  useEffect(() => {
    const current = entryScript(document);
    if (!current) {
      return;
    }
    let lastCheck = Date.now();
    const check = async () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastCheck < CHECK_EVERY_MS) {
        return;
      }
      lastCheck = Date.now();
      try {
        if (await isOutdated(current)) {
          setOpen(true);
        }
      } catch {
        /* offline or the server is restarting; the next check tries again */
      }
    };
    const timer = setInterval(check, 60 * 1000);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  useEffect(() => {
    if (open) {
      announcePolite({ message: localize('com_ui_update_title'), isStatus: true });
    }
  }, [open, announcePolite, localize]);

  if (!open) {
    return null;
  }
  return (
    <section
      aria-labelledby={titleId}
      className="fixed left-1/2 top-16 z-[999] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-xl border border-border-medium bg-surface-primary p-4 text-text-primary shadow-lg"
    >
      <h2 id={titleId} className="text-sm font-semibold">
        {localize('com_ui_update_title')}
      </h2>
      <p className="mt-1 text-sm text-text-secondary">{localize('com_ui_update_body')}</p>
      <div className="mt-3 flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)}>
          {localize('com_ui_later')}
        </Button>
        <Button type="button" variant="submit" size="sm" onClick={() => window.location.reload()}>
          {localize('com_ui_reload')}
        </Button>
      </div>
    </section>
  );
}
