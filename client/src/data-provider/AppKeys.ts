import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { QueryKeys, dataService } from 'librechat-data-provider';
import type { UseMutationResult, QueryObserverResult } from '@tanstack/react-query';
import type {
  AppKeysParams,
  AppKeysResponse,
  AppKeyCreateParams,
  AppKeySecretResponse,
  AppKeyRegenerateResponse,
} from 'librechat-data-provider';

/** The API keys panel: the caller's app keys (or everyone's, `view: 'admin'`) with usage. */
export const useAppKeysQuery = (params: AppKeysParams): QueryObserverResult<AppKeysResponse> =>
  useQuery<AppKeysResponse>(
    [QueryKeys.appKeys, params.days ?? 30, params.view ?? ''],
    () => dataService.getAppKeys(params),
    { refetchOnWindowFocus: false, keepPreviousData: true },
  );

/** Every change refreshes the list: usage, agents and caps all come from it. */
function useAppKeyMutation<TData, TVariables>(
  fn: (variables: TVariables) => Promise<TData>,
): UseMutationResult<TData, unknown, TVariables> {
  const queryClient = useQueryClient();
  return useMutation(fn, {
    onSuccess: () => {
      queryClient.invalidateQueries([QueryKeys.appKeys]);
    },
  });
}

export const useCreateAppKeyMutation = (): UseMutationResult<
  AppKeySecretResponse,
  unknown,
  AppKeyCreateParams
> => useAppKeyMutation((params: AppKeyCreateParams) => dataService.createAppKey(params));

export const useUpdateAppKeyMutation = (): UseMutationResult<
  { updated: boolean },
  unknown,
  AppKeyCreateParams & { keyId: string }
> =>
  useAppKeyMutation(({ keyId, ...params }: AppKeyCreateParams & { keyId: string }) =>
    dataService.updateAppKey(keyId, params),
  );

export const useRegenerateAppKeyMutation = (): UseMutationResult<
  AppKeyRegenerateResponse,
  unknown,
  string
> => useAppKeyMutation((keyId: string) => dataService.regenerateAppKey(keyId));

export const useRevokeAppKeyMutation = (): UseMutationResult<
  { deleted: boolean },
  unknown,
  string
> => useAppKeyMutation((keyId: string) => dataService.revokeAppKey(keyId));

export const useSetAppKeyCapMutation = (): UseMutationResult<
  { updated: boolean },
  unknown,
  { keyId: string; dailyTokenCap: number | null }
> =>
  useAppKeyMutation(({ keyId, dailyTokenCap }: { keyId: string; dailyTokenCap: number | null }) =>
    dataService.setAppKeyCap(keyId, dailyTokenCap),
  );
