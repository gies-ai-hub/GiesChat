import React from 'react';
import '@testing-library/jest-dom/extend-expect';
import userEvent from '@testing-library/user-event';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { TOUR_REPLAY_EVENT, TOUR_REPLAY_KEY } from '~/components/Tour';
import More from '../More';

jest.mock('~/hooks', () => ({ useLocalize: () => (key: string) => key }));
jest.mock('@librechat/client', () => ({ useMediaQuery: () => false }));

function Path() {
  return <span data-testid="path">{useLocation().pathname}</span>;
}

async function takeTourFrom(path: string) {
  const onReplay = jest.fn();
  window.addEventListener(TOUR_REPLAY_EVENT, onReplay);
  render(
    <MemoryRouter initialEntries={[path]}>
      <More />
      <Path />
    </MemoryRouter>,
  );
  await userEvent.click(screen.getByTestId('nav-more-button'));
  await userEvent.click(await screen.findByTestId('nav-more-tour'));
  window.removeEventListener(TOUR_REPLAY_EVENT, onReplay);
  return onReplay;
}

describe('More → Take the tour', () => {
  afterEach(() => sessionStorage.clear());

  it('runs the dashboard tour in place on /admin', async () => {
    const onReplay = await takeTourFrom('/admin');
    expect(onReplay).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('path')).toHaveTextContent('/admin');
    expect(sessionStorage.getItem(TOUR_REPLAY_KEY)).toBeNull();
  });

  it('sends other pages to a new chat for the chat tour', async () => {
    const onReplay = await takeTourFrom('/skills');
    expect(onReplay).not.toHaveBeenCalled();
    expect(screen.getByTestId('path')).toHaveTextContent('/c/new');
    expect(sessionStorage.getItem(TOUR_REPLAY_KEY)).toBe('1');
  });
});
