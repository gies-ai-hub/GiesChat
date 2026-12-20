import { useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { dataService, QueryKeys } from 'librechat-data-provider';
import type {
  TIssueReportDetail,
  TIssueReportsResponse,
  TReplayRun,
  TSubmitIssueRequest,
  TSubmitIssueResponse,
} from 'librechat-data-provider';
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query';

export const useSubmitIssueMutation = (): UseMutationResult<
  TSubmitIssueResponse,
  unknown,
  TSubmitIssueRequest
> => useMutation((payload: TSubmitIssueRequest) => dataService.submitIssue(payload));

export const useIssueReportsQuery = (enabled = true): UseQueryResult<TIssueReportsResponse> =>
  useQuery([QueryKeys.issueReports], () => dataService.getIssueReports(), {
    enabled,
    refetchOnWindowFocus: false,
  });

export const useIssueReportQuery = (
  reportId: string,
  enabled = true,
): UseQueryResult<TIssueReportDetail> =>
  useQuery([QueryKeys.issueReport, reportId], () => dataService.getIssueReport(reportId), {
    enabled: enabled && !!reportId,
    refetchOnWindowFocus: false,
  });

const useInvalidateReports = () => {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries([QueryKeys.issueReport]);
    queryClient.invalidateQueries([QueryKeys.issueReports]);
  };
};

/** Polls every 2 seconds while the run is going; when it ends, refreshes the report and the list. */
export const useReplayRunQuery = (runId?: string): UseQueryResult<TReplayRun> => {
  const invalidate = useInvalidateReports();
  const lastStatus = useRef<string>();
  return useQuery([QueryKeys.replayRun, runId], () => dataService.getReplayRun(runId as string), {
    enabled: !!runId,
    refetchOnWindowFocus: false,
    refetchInterval: (data) => (data?.status === 'running' ? 2000 : false),
    onSuccess: (data) => {
      if (lastStatus.current === 'running' && data.status !== 'running') {
        invalidate();
      }
      lastStatus.current = data.status;
    },
  });
};

export const useStartReplayMutation = (): UseMutationResult<{ runId: string }, unknown, string> => {
  const invalidate = useInvalidateReports();
  return useMutation((reportId: string) => dataService.startReplay(reportId), {
    onSuccess: invalidate,
  });
};

export const useStopReplayMutation = (): UseMutationResult<
  { stopped: boolean },
  unknown,
  string
> => {
  const invalidate = useInvalidateReports();
  return useMutation((runId: string) => dataService.stopReplay(runId), { onSuccess: invalidate });
};
