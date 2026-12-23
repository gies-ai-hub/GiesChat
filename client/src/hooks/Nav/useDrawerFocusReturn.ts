import { useEffect, useRef } from 'react';
import { OPEN_SIDEBAR_ID } from '~/components/Chat/Menus/OpenSidebar';
import { mainTextareaId } from '~/common';

const MODAL_SELECTOR = '[role="dialog"], [role="alertdialog"], [role="menu"]';

/** Whether focusing a text box would pop up an on-screen keyboard (as in useFocusChatEffect). */
function isTouchOnly(): boolean {
  const coarse = window.matchMedia?.('(pointer: coarse)').matches === true;
  const hover = window.matchMedia?.('(hover: hover)').matches === true;
  return coarse || !hover;
}

function focusById(id: string): boolean {
  const element = document.getElementById(id);
  if (element == null) {
    return false;
  }
  element.focus();
  return document.activeElement === element;
}

/**
 * WCAG 2.4.3 (Focus Order): on small screens the sidebar is a drawer, and while it is open
 * the page behind it is inert. When it closes, focus would stay inside the now-inert
 * drawer. This hands focus back to the page:
 * - to the chat text box when the drawer closed because a conversation was picked
 *   (the address changed), except on touch-only devices, where that would open the keyboard;
 * - otherwise to the button that opens the drawer.
 *
 * Lives outside UnifiedSidebar.tsx so that file stays mergeable with upstream (issue #11).
 */
export default function useDrawerFocusReturn(isSmallScreen: boolean, expanded: boolean) {
  const wasExpanded = useRef(expanded);
  const openedAtPath = useRef(window.location.pathname);

  useEffect(() => {
    const was = wasExpanded.current;
    wasExpanded.current = expanded;
    if (expanded) {
      openedAtPath.current = window.location.pathname;
      return;
    }
    if (!was || !isSmallScreen) {
      return;
    }

    const activeAtClose = document.activeElement;
    if (activeAtClose != null && activeAtClose.closest(MODAL_SELECTOR) != null) {
      return;
    }

    /* Deferred so a conversation pick has navigated, and the chat's own focus request has run. */
    const timer = window.setTimeout(() => {
      const active = document.activeElement;
      const textarea = document.getElementById(mainTextareaId);
      if (textarea != null && active === textarea) {
        return;
      }
      if (active !== activeAtClose && active != null && active !== document.body) {
        /* Something else took focus in the meantime. */
        return;
      }
      const picked = window.location.pathname !== openedAtPath.current;
      if (picked && !isTouchOnly() && focusById(mainTextareaId)) {
        return;
      }
      focusById(OPEN_SIDEBAR_ID);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [expanded, isSmallScreen]);
}
