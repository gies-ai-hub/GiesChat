import React from 'react';
import userEvent from '@testing-library/user-event';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/extend-expect';
import type { AdminAgentUsage, AgentEmbed } from 'librechat-data-provider';
import AnnouncerContext from '~/Providers/AnnouncerContext';
import EmbedDialog from '../EmbedDialog';

const mockUpdate = jest.fn();
const mockRevoke = jest.fn();
const mockAnnounce = jest.fn();

jest.mock('librechat-data-provider', () => {
  const actual = jest.requireActual('librechat-data-provider');
  return {
    ...actual,
    dataService: {
      ...actual.dataService,
      updateAdminAgentEmbed: (id: string, settings: unknown) => mockUpdate(id, settings),
      revokeAdminAgentEmbed: (id: string) => mockRevoke(id),
    },
  };
});

jest.mock('@librechat/client', () => {
  const actual = jest.requireActual('@librechat/client');
  return { ...actual, useToastContext: () => ({ showToast: jest.fn() }) };
});

const EMBED: AgentEmbed = { key: 'key_1', audience: 'public', greeting: null, theme: 'light' };

const agent = (embed: AgentEmbed | null) =>
  ({ agent_id: 'agent_1', name: 'Case Coach', embed }) as AdminAgentUsage;

const renderDialog = (embed: AgentEmbed | null) =>
  render(
    <AnnouncerContext.Provider
      value={{ announcePolite: mockAnnounce, announceAssertive: mockAnnounce }}
    >
      <QueryClientProvider client={new QueryClient()}>
        <EmbedDialog agent={agent(embed)} onOpenChange={jest.fn()} />
      </QueryClientProvider>
    </AnnouncerContext.Provider>,
  );

beforeEach(() => {
  jest.clearAllMocks();
  mockUpdate.mockResolvedValue({ embed: EMBED });
  mockRevoke.mockResolvedValue({});
});

describe('EmbedDialog', () => {
  it('moves focus to Copy snippet and announces it once embedding is turned on', async () => {
    renderDialog(null);
    await userEvent.click(screen.getByRole('button', { name: 'Turn on embedding' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Copy snippet' })).toHaveFocus());
    expect(mockAnnounce).toHaveBeenCalledWith({ message: 'Embedding is on', isStatus: true });
  });

  it('announces saved settings and returns focus to Copy snippet', async () => {
    renderDialog(EMBED);
    await userEvent.click(screen.getByRole('button', { name: 'Edit settings' }));
    expect(screen.getByRole('radio', { name: /Anyone with the link/ })).toHaveFocus();

    await userEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copy snippet' })).toHaveFocus());
    expect(mockAnnounce).toHaveBeenCalledWith({ message: 'Embed settings saved', isStatus: true });
  });

  it('moves focus to the settings and announces it when the link is revoked', async () => {
    renderDialog(EMBED);
    await userEvent.click(screen.getByRole('button', { name: 'Revoke link' }));

    await waitFor(() =>
      expect(screen.getByRole('radio', { name: /Anyone with the link/ })).toHaveFocus(),
    );
    expect(mockAnnounce).toHaveBeenCalledWith({ message: 'Embed link revoked', isStatus: true });
    expect(mockRevoke).toHaveBeenCalledWith('agent_1');
  });
});
