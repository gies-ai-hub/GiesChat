import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Constants, EModelEndpoint } from 'librechat-data-provider';
import CareerIntake from '../CareerIntake';

const mockSubmitMessage = jest.fn();
const mockConversation = {
  endpoint: EModelEndpoint.agents,
  agent_id: 'agent_gies_career_prep',
  conversationId: Constants.NEW_CONVO,
};

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
  useSubmitMessage: () => ({ submitMessage: mockSubmitMessage }),
}));
jest.mock('~/hooks/Files/useFileHandling', () => ({
  __esModule: true,
  default: () => ({ handleFiles: jest.fn() }),
}));
jest.mock('~/Providers', () => ({
  useChatContext: () => ({
    conversation: mockConversation,
    filesLoading: false,
    setFilesLoading: jest.fn(),
  }),
}));

const renderWithComposer = () =>
  render(
    <>
      <textarea id="prompt-textarea" aria-label="Message" />
      <CareerIntake />
    </>,
  );

describe('CareerIntake dialog', () => {
  beforeEach(() => mockSubmitMessage.mockClear());

  it('is a modal dialog named by its title and described by its intro, with focus inside', () => {
    renderWithComposer();
    const dialog = screen.getByRole('dialog', { name: 'com_ui_career_intake_title' });
    expect(dialog).toHaveAccessibleDescription('com_ui_career_intake_desc');
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
  });

  it('closes on Escape, like Skip, and returns focus to the chat box', async () => {
    renderWithComposer();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    /* Radix runs its close autofocus in a timeout after the content unmounts. */
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Message' })).toHaveFocus());
    expect(mockSubmitMessage).not.toHaveBeenCalled();
  });

  it('stays open on a click outside, so a half-filled form is not lost', () => {
    renderWithComposer();
    fireEvent.pointerDown(document.body);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('closes on Skip without sending anything', () => {
    renderWithComposer();
    fireEvent.click(screen.getByRole('button', { name: 'com_ui_career_skip' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockSubmitMessage).not.toHaveBeenCalled();
  });
});
