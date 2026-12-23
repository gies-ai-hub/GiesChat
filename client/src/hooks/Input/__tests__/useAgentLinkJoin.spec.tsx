import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { QueryKeys } from 'librechat-data-provider';
import useAgentLinkJoin from '../useAgentLinkJoin';

const mockJoin = jest.fn();
jest.mock('~/data-provider/AgentLinks', () => ({
  joinAgentLink: (agentId: string) => mockJoin(agentId),
}));

const setup = (loadFailed: boolean) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = jest.spyOn(client, 'invalidateQueries');
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(({ failed }) => useAgentLinkJoin('agent_x', failed), {
    wrapper,
    initialProps: { failed: loadFailed },
  });
  return { ...hook, invalidate };
};

describe('useAgentLinkJoin', () => {
  beforeEach(() => mockJoin.mockReset());

  it('does nothing while the agent loads', () => {
    const { result } = setup(false);
    expect(mockJoin).not.toHaveBeenCalled();
    expect(result.current).toBe(false);
  });

  it('joins once when the agent fails to load, then reloads it', async () => {
    mockJoin.mockResolvedValue({ granted: true });
    const { result, rerender, invalidate } = setup(true);
    rerender({ failed: true });

    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [QueryKeys.agent, 'agent_x'] }),
    );
    expect(mockJoin).toHaveBeenCalledTimes(1);
    expect(result.current).toBe(false);
  });

  it('reports a refusal when the link is off', async () => {
    mockJoin.mockRejectedValue(new Error('403'));
    const { result } = setup(true);
    await waitFor(() => expect(result.current).toBe(true));
  });
});
