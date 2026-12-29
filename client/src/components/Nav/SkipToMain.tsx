import type { MouseEvent } from 'react';
import { useLocalize } from '~/hooks';

/**
 * WCAG 2.4.1 (Bypass Blocks): the sidebar comes before the page in the tab order, so this
 * link is the first focusable element. It is hidden until it receives focus, and moves
 * focus to the page's `<main>` (the chat, or the page another route renders).
 *
 * The `<main>` is made focusable only for that move, so a click inside it never focuses it.
 * Presentation.tsx is shared with upstream, so it is left unchanged (issue #11).
 */
export default function SkipToMain() {
  const localize = useLocalize();

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    const main = document.querySelector<HTMLElement>('main');
    if (main == null) {
      return;
    }
    if (!main.hasAttribute('tabindex')) {
      main.setAttribute('tabindex', '-1');
      main.addEventListener('blur', () => main.removeAttribute('tabindex'), { once: true });
    }
    main.focus();
  };

  return (
    <a
      href="#main"
      onClick={handleClick}
      className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[1000] focus:rounded-lg focus:border focus:border-border-input focus:bg-surface-primary focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-text-primary focus:shadow-lg"
    >
      {localize('com_ui_skip_to_main')}
    </a>
  );
}
