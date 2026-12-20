import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { dataService, QueryKeys } from 'librechat-data-provider';
import type { ReactNode } from 'react';
import { useReplayRunQuery } from '../Issues';

jest.mock('librechat-data-provider', () => ({
  ...jest.requireActual('librechat-data-provider'),
  dataService: { getReplayRun: jest.fn() },
}));

const getReplayRun = dataService.getReplayRun as jest.Mock;

describe('useReplayRunQuery', () => {
  it('refreshes the report and the list once a run finishes, not on every poll', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    getReplayRun.mockResolvedValue({ runId: 'r1', status: 'running' });

    const { result } = renderHook(() => useReplayRunQuery('r1'), { wrapper });
    await waitFor(() => expect(result.current.data?.status).toBe('running'));
    expect(invalidate).not.toHaveBeenCalled();

    getReplayRun.mockResolvedValue({ runId: 'r1', status: 'reproduced' });
    await result.current.refetch();
    await waitFor(() => expect(result.current.data?.status).toBe('reproduced'));
    expect(invalidate).toHaveBeenCalledWith([QueryKeys.issueReports]);
    expect(invalidate).toHaveBeenCalledWith([QueryKeys.issueReport]);
  });
});
