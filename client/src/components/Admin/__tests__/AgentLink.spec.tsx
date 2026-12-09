import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RecoilRoot } from 'recoil';
import AgentLink from '../AgentLink';

const mockCopy = jest.fn((_text: string) => true);
jest.mock('copy-to-clipboard', () => (text: string) => mockCopy(text));

const URL = `${window.location.origin}/c/new?agent_id=agent_1`;

const renderLink = (prepareOpen?: () => Promise<unknown>) =>
  render(
    <RecoilRoot>
      <AgentLink agentId="agent_1" name="Case Coach" prepareOpen={prepareOpen} />
    </RecoilRoot>,
  );

describe('AgentLink', () => {
  beforeEach(() => jest.clearAllMocks());

  it('shows the chat link, copies it, and opens it in a new tab', async () => {
    renderLink();
    const field = screen.getByLabelText('Agent link');
    expect(field).toHaveValue(URL);
    expect(field).toHaveAccessibleDescription(/Only people who can see this agent/);

    await userEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(mockCopy).toHaveBeenCalledWith(URL);

    const open = screen.getByRole('link', { name: 'Open Case Coach in chat in a new tab' });
    expect(open).toHaveAttribute('href', URL);
    expect(open).toHaveAttribute('target', '_blank');
  });

  it("grants access before opening someone else's agent", async () => {
    const tab = { location: { href: '' }, close: jest.fn() };
    const openSpy = jest.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    const prepareOpen = jest.fn(() => Promise.resolve());
    renderLink(prepareOpen);

    await userEvent.click(
      screen.getByRole('link', { name: 'Open Case Coach in chat in a new tab' }),
    );
    expect(prepareOpen).toHaveBeenCalledTimes(1);
    expect(openSpy).toHaveBeenCalledWith('', '_blank');
    await waitFor(() => expect(tab.location.href).toBe(URL));
    openSpy.mockRestore();
  });
});
