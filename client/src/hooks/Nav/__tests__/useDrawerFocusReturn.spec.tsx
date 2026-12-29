import { act, render, screen, waitFor } from '@testing-library/react';
import { OPEN_SIDEBAR_ID } from '~/components/Chat/Menus/OpenSidebar';
import useDrawerFocusReturn from '../useDrawerFocusReturn';
import { mainTextareaId } from '~/common';

jest.mock('~/components/Chat/Menus/OpenSidebar', () => ({
  OPEN_SIDEBAR_ID: 'open-sidebar-button',
}));

const OPEN_LABEL = 'Open sidebar';
const CLOSE_LABEL = 'Close sidebar';
const COMPOSER_LABEL = 'Message';

function setPointer({ coarse }: { coarse: boolean }) {
  /* A touch-only device has a coarse pointer and no hover; a laptop is the reverse. */
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: query.includes('coarse') === coarse,
  }));
}

function Layout({ isSmallScreen, expanded }: { isSmallScreen: boolean; expanded: boolean }) {
  useDrawerFocusReturn(isSmallScreen, expanded);
  return (
    <>
      <div inert={expanded ? undefined : ''}>
        <button type="button">{CLOSE_LABEL}</button>
      </div>
      <div inert={expanded && isSmallScreen ? '' : undefined}>
        <button type="button" id={OPEN_SIDEBAR_ID}>
          {OPEN_LABEL}
        </button>
        <textarea id={mainTextareaId} aria-label={COMPOSER_LABEL} />
      </div>
    </>
  );
}

const openDrawerAndFocusClose = (isSmallScreen = true) => {
  const view = render(<Layout isSmallScreen={isSmallScreen} expanded />);
  screen.getByRole('button', { name: CLOSE_LABEL }).focus();
  return view;
};

describe('useDrawerFocusReturn (WCAG 2.4.3)', () => {
  beforeEach(() => {
    window.history.pushState({}, '', '/c/first');
    setPointer({ coarse: false });
  });

  it('returns focus to the open button when the drawer is dismissed', async () => {
    const { rerender } = openDrawerAndFocusClose();
    rerender(<Layout isSmallScreen expanded={false} />);
    await waitFor(() => expect(screen.getByRole('button', { name: OPEN_LABEL })).toHaveFocus());
  });

  it('focuses the chat text box when the drawer closed because a conversation was picked', async () => {
    const { rerender } = openDrawerAndFocusClose();
    act(() => window.history.pushState({}, '', '/c/second'));
    rerender(<Layout isSmallScreen expanded={false} />);
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: COMPOSER_LABEL })).toHaveFocus(),
    );
  });

  it('uses the open button on touch-only devices, where the text box would open the keyboard', async () => {
    setPointer({ coarse: true });
    const { rerender } = openDrawerAndFocusClose();
    act(() => window.history.pushState({}, '', '/c/second'));
    rerender(<Layout isSmallScreen expanded={false} />);
    await waitFor(() => expect(screen.getByRole('button', { name: OPEN_LABEL })).toHaveFocus());
  });

  it('leaves focus alone when something else already took it', async () => {
    const { rerender } = openDrawerAndFocusClose();
    rerender(<Layout isSmallScreen expanded={false} />);
    const textbox = screen.getByRole('textbox', { name: COMPOSER_LABEL });
    textbox.focus();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(textbox).toHaveFocus();
  });

  it('does nothing on wide screens, where the sidebar is not a drawer', async () => {
    const { rerender } = openDrawerAndFocusClose(false);
    rerender(<Layout isSmallScreen={false} expanded={false} />);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.getByRole('button', { name: CLOSE_LABEL })).toHaveFocus();
  });
});
