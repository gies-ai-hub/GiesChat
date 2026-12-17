import { createElement } from 'react';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { QueryKeys } from 'librechat-data-provider';
import type { ReactNode } from 'react';
import { useUpdateAdminAgentTranscriptsMutation } from '../mutations';

jest.mock('librechat-data-provider', () => {
  const actual = jest.requireActual('librechat-data-provider');
  return {
    ...actual,
    dataService: {
      ...actual.dataService,
      updateAdminAgentTranscripts: () =>
        Promise.resolve({ transcripts: { enabled: true, since: '2026-12-16T23:56:01.936Z' } }),
    },
  };
});

describe('useUpdateAdminAgentTranscriptsMutation', () => {
  it("refreshes the chat's agent list, which decides whether students see the notice", async () => {
    const client = new QueryClient();
    const invalidate = jest.spyOn(client, 'invalidateQueries');
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client }, children);

    const { result } = renderHook(() => useUpdateAdminAgentTranscriptsMutation(), { wrapper });
    await act(() => result.current.mutateAsync({ agentId: 'agent_t', enabled: true }));

    expect(invalidate).toHaveBeenCalledWith([QueryKeys.agents]);
    expect(invalidate).toHaveBeenCalledWith([QueryKeys.adminAgentUsage]);
  });
});
