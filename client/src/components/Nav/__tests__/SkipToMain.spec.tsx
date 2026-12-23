import { fireEvent, render, screen } from '@testing-library/react';
import SkipToMain from '../SkipToMain';

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
}));

const LINK_NAME = 'com_ui_skip_to_main';
const SIDEBAR_BUTTON = 'Sidebar control';

function Page({ mainTabIndex }: { mainTabIndex?: number }) {
  return (
    <>
      <SkipToMain />
      <nav>
        <button type="button">{SIDEBAR_BUTTON}</button>
      </nav>
      <main tabIndex={mainTabIndex} data-testid="main" />
    </>
  );
}

describe('SkipToMain (WCAG 2.4.1)', () => {
  it('is the first focusable element and is named for where it goes', () => {
    render(<Page />);
    const link = screen.getByRole('link', { name: LINK_NAME });
    const focusable = document.querySelectorAll('a[href], button');
    expect(focusable[0]).toBe(link);
  });

  it('is hidden until it has focus', () => {
    render(<Page />);
    expect(screen.getByRole('link', { name: LINK_NAME })).toHaveClass(
      'sr-only',
      'focus:not-sr-only',
    );
  });

  it('moves focus to the main region and past the sidebar', () => {
    render(<Page />);
    fireEvent.click(screen.getByRole('link', { name: LINK_NAME }));
    const main = screen.getByTestId('main');
    expect(main).toHaveFocus();
    expect(main).toHaveAttribute('tabindex', '-1');
  });

  it('makes the main region focusable only until focus leaves it', () => {
    render(<Page />);
    fireEvent.click(screen.getByRole('link', { name: LINK_NAME }));
    const main = screen.getByTestId('main');
    main.blur();
    expect(main).not.toHaveAttribute('tabindex');
  });

  it('keeps a tabindex the page set itself', () => {
    render(<Page mainTabIndex={-1} />);
    fireEvent.click(screen.getByRole('link', { name: LINK_NAME }));
    const main = screen.getByTestId('main');
    expect(main).toHaveFocus();
    main.blur();
    expect(main).toHaveAttribute('tabindex', '-1');
  });
});
