import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { AgentPanelProvider, useAgentPanelContext } from '../AgentPanelContext';
import { Panel } from '~/common';

jest.mock('~/data-provider', () => ({
  useAvailableToolsQuery: () => ({ data: undefined }),
  useGetActionsQuery: () => ({ data: undefined }),
  useGetStartupConfig: () => ({ data: undefined }),
  useMCPToolsQuery: () => ({ data: undefined, isFetching: false }),
}));
jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
  useGetAgentsConfig: () => ({ agentsConfig: undefined, endpointsConfig: undefined }),
  useMCPConnectionStatus: () => ({ connectionStatus: undefined }),
  useMCPServerManager: () => ({
    availableMCPServers: [],
    isLoading: false,
    availableMCPServersMap: {},
  }),
}));

const BACK = 'Back';
const MODEL = 'Model';

/**
 * A stand-in for the builder and the Model panel: each swap unmounts the pressed button. The
 * Back button is found by its accessible name, as upstream's shared BackButton names it.
 */
function Panels() {
  const { activePanel, setActivePanel } = useAgentPanelContext();
  if (activePanel === Panel.model) {
    return (
      <button
        type="button"
        aria-label="com_ui_back_to_builder"
        onClick={() => setActivePanel(Panel.builder)}
      >
        {BACK}
      </button>
    );
  }
  return (
    <button
      type="button"
      data-panel-opener={Panel.model}
      onClick={() => setActivePanel(Panel.model)}
    >
      {MODEL}
    </button>
  );
}

const renderPanels = () =>
  render(
    <>
      <input aria-label="Elsewhere" />
      <AgentPanelProvider>
        <Panels />
      </AgentPanelProvider>
    </>,
  );

describe('AgentPanelProvider focus on panel switches (WCAG 2.4.3)', () => {
  it('moves focus to the Back button when a sub-panel opens, and back to its opener on Back', () => {
    renderPanels();
    const model = screen.getByRole('button', { name: 'Model' });
    model.focus();
    fireEvent.click(model);

    const back = screen.getByRole('button', { name: 'com_ui_back_to_builder' });
    expect(back).toHaveFocus();

    fireEvent.click(back);
    expect(screen.getByRole('button', { name: 'Model' })).toHaveFocus();
  });

  it('leaves focus alone when it is not stranded', () => {
    renderPanels();
    const elsewhere = screen.getByRole('textbox', { name: 'Elsewhere' });
    elsewhere.focus();
    fireEvent.click(screen.getByRole('button', { name: 'Model' }));

    expect(screen.getByRole('button', { name: 'com_ui_back_to_builder' })).toBeInTheDocument();
    expect(elsewhere).toHaveFocus();
  });
});
