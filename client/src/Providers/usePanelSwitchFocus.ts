import { useEffect, useRef } from 'react';
import { Panel } from '~/common';

/**
 * Keeps keyboard focus in place when the agent builder swaps panels (WCAG 2.4.3).
 *
 * Model, Advanced and Version replace the builder with a panel, and Back replaces it again.
 * Each swap unmounts the button that was pressed, so focus fell to the top of the dialog or to
 * <body>, and keyboard users had to tab back through the whole form. Now:
 * - opening a panel focuses its Back button, found by its accessible name (`backLabel`, the
 *   same `com_ui_back_to_builder` text upstream's shared BackButton uses), so the panels
 *   themselves need no changes;
 * - Back focuses the button that opened the panel, marked `data-panel-opener="<panel>"`.
 *
 * Only stranded focus is moved (on <body>, or on the dialog itself after OGDialogContent
 * re-homes it), so a switch the user didn't make never takes focus from where they are.
 *
 * Kept in its own Gies file so AgentPanelContext, a shared LibreChat file, changes by one line
 * (issue #11).
 */
export default function usePanelSwitchFocus(activePanel: Panel, backLabel: string): void {
  const previousPanel = useRef(activePanel);

  useEffect(() => {
    const from = previousPanel.current;
    previousPanel.current = activePanel;
    if (from === activePanel) {
      return;
    }
    const active = document.activeElement;
    const inDialog = active instanceof HTMLElement && active.getAttribute('role') === 'dialog';
    if (active != null && active !== document.body && !inDialog) {
      return;
    }
    const scope: ParentNode = inDialog ? active : document;
    const target =
      activePanel === Panel.builder
        ? scope.querySelector<HTMLElement>(`[data-panel-opener="${from}"]`)
        : Array.from(scope.querySelectorAll<HTMLElement>('button[aria-label]')).find(
            (button) => button.getAttribute('aria-label') === backLabel,
          );
    target?.focus();
  }, [activePanel, backLabel]);
}
