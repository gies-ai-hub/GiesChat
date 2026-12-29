import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Welcome from '../Welcome';

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
}));
jest.mock('~/components/ui', () => ({ BackgroundToggle: () => null }));
jest.mock('../Reel', () => ({ __esModule: true, default: () => null }));
jest.mock('../Faculty', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

describe('Welcome landmarks (WCAG 1.3.1, 2.4.1)', () => {
  it('puts the page content in one main region, between the navigation and the footer', () => {
    render(
      <MemoryRouter>
        <Welcome />
      </MemoryRouter>,
    );
    const main = screen.getByRole('main');
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(main).toContainElement(screen.getByRole('heading', { level: 1 }));
    expect(main).not.toContainElement(screen.getByRole('navigation'));
    expect(main).not.toContainElement(screen.getByRole('contentinfo'));
  });
});
