import React from 'react';
import { RecoilRoot } from 'recoil';
import userEvent from '@testing-library/user-event';
import { render, screen, waitFor } from '@testing-library/react';
import type { MutableSnapshot } from 'recoil';
import Fork from '../Fork';
import store from '~/store';

const mockMutate = jest.fn();

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string, vars?: Record<string, string>) =>
    vars ? `${key}:${Object.values(vars).join(',')}` : key,
  useNavigateToConvo: () => ({ navigateToConvo: jest.fn() }),
}));

jest.mock('~/data-provider', () => ({
  useForkConvoMutation: () => ({ mutate: mockMutate }),
}));

jest.mock('@librechat/client', () => ({
  useToastContext: () => ({ showToast: jest.fn() }),
}));

const renderFork = (init?: (snapshot: MutableSnapshot) => void) =>
  render(
    <RecoilRoot initializeState={init}>
      <Fork messageId="m1" conversationId="c1" forkingSupported={true} isLast={true} />
    </RecoilRoot>,
  );

beforeEach(() => mockMutate.mockClear());

describe('Fork menu', () => {
  it('names every option and explains it, then forks and closes on pick', async () => {
    const user = userEvent.setup();
    renderFork();

    const trigger = screen.getByRole('button', { name: 'com_ui_fork_open_menu' });
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await user.click(trigger);
    const dialog = await screen.findByRole('dialog', { name: 'com_ui_fork_from_message' });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    const visible = screen.getByRole('button', { name: 'com_ui_fork_visible' });
    expect(visible).toHaveAccessibleDescription('com_ui_fork_info_visible');
    expect(
      screen.getByRole('button', { name: 'com_ui_fork_all_target (com_endpoint_default)' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('checkbox', { name: 'com_ui_fork_remember' }),
    ).toHaveAccessibleDescription('com_ui_fork_info_remember');

    const about = screen.getByRole('button', { name: 'com_ui_fork_about' });
    const panel = document.getElementById(about.getAttribute('aria-controls') ?? '');
    expect(panel).not.toBeVisible();
    await user.click(about);
    expect(about).toHaveAttribute('aria-expanded', 'true');
    expect(panel).toBeVisible();

    await user.click(visible);
    expect(mockMutate).toHaveBeenCalledWith(
      expect.objectContaining({ messageId: 'm1', conversationId: 'c1', option: 'directPath' }),
    );
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  });

  it('names the direct action and opens no menu when an option is remembered', async () => {
    const user = userEvent.setup();
    renderFork(({ set }) => {
      set(store.rememberDefaultFork, true);
      set(store.forkSetting, 'includeBranches');
    });

    const trigger = screen.getByRole('button', { name: 'com_ui_fork_with:com_ui_fork_branches' });
    expect(trigger).not.toHaveAttribute('aria-expanded');
    expect(trigger).not.toHaveAttribute('aria-haspopup');

    await user.click(trigger);
    expect(mockMutate).toHaveBeenCalledWith(expect.objectContaining({ option: 'includeBranches' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('renders nothing in an embedded chat', () => {
    const { container } = renderFork(({ set }) =>
      set(store.embed, {
        id: 'agent_1',
        name: 'Business Minor Chatbot',
        avatar: null,
        audience: 'public',
        greeting: null,
        theme: 'light',
      }),
    );
    expect(container).toBeEmptyDOMElement();
  });
});
