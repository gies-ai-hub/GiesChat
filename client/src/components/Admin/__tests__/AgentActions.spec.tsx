import React from 'react';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/extend-expect';
import type { AdminAgentUsage } from 'librechat-data-provider';
import AgentActions from '../AgentActions';

const agent = (overrides: Partial<AdminAgentUsage> = {}) =>
  ({
    agent_id: 'agent_1',
    name: 'Case Coach',
    canDelete: false,
    embed: null,
    isAuthor: true,
    isCoAdmin: false,
    isCollaborator: false,
    ...overrides,
  }) as AdminAgentUsage;

const renderActions = (row: AdminAgentUsage) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AgentActions
        agent={row}
        draftsExpanded={false}
        onOpenAgent={jest.fn()}
        onEditAgent={jest.fn()}
        onEditOwnDraft={jest.fn()}
        onEmbedAgent={jest.fn()}
        onApiAccess={jest.fn()}
        onToggleDrafts={jest.fn()}
        onDeleted={jest.fn()}
      />
    </QueryClientProvider>,
  );

describe('AgentActions', () => {
  it('says in the Embed button name when embedding is on, and marks it with a dot', () => {
    renderActions(
      agent({ embed: { key: 'k', audience: 'public', greeting: null, theme: 'light' } }),
    );
    const embed = screen.getByRole('button', { name: 'Embed Case Coach (on)' });
    expect(embed.querySelector('span[aria-hidden="true"]')).toBeInTheDocument();
  });

  it('names the Embed button plainly when embedding is off', () => {
    renderActions(agent());
    const embed = screen.getByRole('button', { name: 'Embed Case Coach' });
    expect(embed.querySelector('span[aria-hidden="true"]')).toBeNull();
  });
});
