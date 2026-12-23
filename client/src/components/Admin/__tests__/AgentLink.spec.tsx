import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RecoilRoot } from 'recoil';
import AgentLink from '../AgentLink';

const mockCopy = jest.fn((_text: string) => true);
jest.mock('copy-to-clipboard', () => (text: string) => mockCopy(text));

/** No switch unless a test sets the link access, as for someone who doesn't own the agent. */
let mockAccess: { enabled: boolean; joinedCount: number } | undefined;
const mockSetAccess = jest.fn();
jest.mock('~/data-provider/AgentLinks', () => ({
  useAgentLinkAccessQuery: () => ({ data: mockAccess }),
  useSetAgentLinkAccessMutation: () => ({ mutate: mockSetAccess, isLoading: false }),
}));

const URL = `${window.location.origin}/c/new?agent_id=agent_1`;

const renderLink = (prepareOpen?: () => Promise<unknown>) =>
  render(
    <RecoilRoot>
      <AgentLink agentId="agent_1" name="Case Coach" prepareOpen={prepareOpen} />
    </RecoilRoot>,
  );

describe('AgentLink', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAccess = undefined;
  });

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

  it('hides the link access switch from someone who cannot change it', () => {
    renderLink();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('turns link access on, and says who can open the link', async () => {
    mockAccess = { enabled: false, joinedCount: 0 };
    renderLink();
    const toggle = screen.getByRole('switch', { name: 'Anyone with the link can chat' });
    expect(toggle).not.toBeChecked();
    expect(toggle).toHaveAccessibleDescription(/^Off\./);

    await userEvent.click(toggle);
    expect(mockSetAccess).toHaveBeenCalledWith(true, expect.anything());
  });

  it('shows how many joined, and asks before turning off and removing them', async () => {
    mockAccess = { enabled: true, joinedCount: 128 };
    renderLink();
    expect(screen.getByLabelText('Agent link')).toHaveAccessibleDescription(
      /Anyone signed in to GiesChat/,
    );
    const toggle = screen.getByRole('switch', { name: 'Anyone with the link can chat' });
    expect(toggle).toHaveAccessibleDescription(/128 students have joined/);

    await userEvent.click(toggle);
    expect(mockSetAccess).not.toHaveBeenCalled();
    const confirm = screen.getByRole('alertdialog', { name: 'Turn off link access?' });
    expect(confirm).toHaveAccessibleDescription(/The 128 students who joined through the link/);

    /** It stays open until the save ends, then puts focus back on the switch. */
    mockSetAccess.mockImplementation((_enabled, options) => options.onSuccess());
    await userEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    expect(mockSetAccess).toHaveBeenCalledWith(false, expect.anything());
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    await waitFor(() => expect(toggle).toHaveFocus());
  });
});
