import { useMemo } from 'react';
import { useQuery, useInfiniteQuery } from '@tanstack/react-query';
import { QueryKeys, dataService } from 'librechat-data-provider';
import { SystemCapabilities, hasImpliedCapability } from '@librechat/data-schemas/capabilities';
import type {
  QueryClient,
  UseQueryOptions,
  QueryObserverResult,
  UseInfiniteQueryResult,
} from '@tanstack/react-query';
import type {
  AdminUsageParams,
  AdminDashboardView,
  AdminApiKeysResponse,
  AdminGroupListParams,
  AdminTopicsResponse,
  AdminAnalyticsResponse,
  AdminAgentUsageResponse,
  AdminAgentDraftsResponse,
  AdminDraftUpdatePreview,
  AdminGroupListResponse,
  AdminDashboardLayoutResponse,
  AdminWeeklyDigest,
  AdminTestersResponse,
  AdminReviewQueue,
  AdminReviewCard,
  AdminAgentStudentUsageResponse,
  AdminEffectiveCapabilitiesResponse,
  AdminTranscriptListResponse,
  AdminTranscriptResponse,
} from 'librechat-data-provider';
import { getResponseStatus } from '~/utils/errors';

const adminQueryConfig = {
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  refetchOnMount: false,
} as const;

/**
 * Exactly what the dashboard route is gated on server-side: usage aggregation plus
 * the class rosters it reads. Holding `access:admin` alone is not enough — a helpdesk
 * admin must not be shown a nav link to a view that answers 403.
 */
const DASHBOARD_CAPABILITIES: string[] = [
  SystemCapabilities.READ_USAGE,
  SystemCapabilities.READ_GROUPS,
];

/**
 * Capabilities held by the caller. The endpoint is gated by `access:admin`, so a
 * 403 is the canonical "this user is not a professor" answer and must not be retried.
 */
export const useAdminEffectiveCapabilitiesQuery = (
  config?: UseQueryOptions<AdminEffectiveCapabilitiesResponse>,
): QueryObserverResult<AdminEffectiveCapabilitiesResponse> =>
  useQuery<AdminEffectiveCapabilitiesResponse>(
    [QueryKeys.adminEffectiveCapabilities],
    () => dataService.getAdminEffectiveCapabilities(),
    {
      ...adminQueryConfig,
      retry: false,
      ...config,
    },
  );

/**
 * Resolves whether the current user may open the professor dashboard. `isDenied` is
 * only true once the server has actually answered with a 403 — never while loading,
 * so callers do not flash a forbidden state at users who do have access.
 *
 * `enabled` lets a caller that already knows the user cannot hold the capabilities
 * skip the request entirely; a disabled hook reports neither loading nor denied.
 */
export const useAdminAccess = (
  enabled = true,
): {
  hasAdminAccess: boolean;
  /** Holds `manage:agents`: sees the dashboard's Admin tab and acts as owner on every agent. */
  canAdminAgents: boolean;
  /** Holds `test:features`: sees test models and features gated for testers. */
  isTester: boolean;
  isLoading: boolean;
  isDenied: boolean;
  error: unknown;
} => {
  const { data, isLoading, error } = useAdminEffectiveCapabilitiesQuery({ enabled });
  const status = getResponseStatus(error);

  return useMemo(
    () => ({
      hasAdminAccess:
        enabled &&
        data != null &&
        DASHBOARD_CAPABILITIES.every((capability) =>
          hasImpliedCapability(data.capabilities, capability),
        ),
      canAdminAgents:
        enabled &&
        data != null &&
        hasImpliedCapability(data.capabilities, SystemCapabilities.MANAGE_AGENTS),
      isTester:
        enabled &&
        data != null &&
        hasImpliedCapability(data.capabilities, SystemCapabilities.TEST_FEATURES),
      isLoading: enabled && isLoading,
      isDenied: enabled && (status === 403 || status === 401),
      error: error != null && status !== 403 && status !== 401 ? error : null,
    }),
    [enabled, data, isLoading, error, status],
  );
};

export const useAdminGroupsQuery = (
  params?: AdminGroupListParams,
  config?: UseQueryOptions<AdminGroupListResponse>,
): QueryObserverResult<AdminGroupListResponse> =>
  useQuery<AdminGroupListResponse>(
    [QueryKeys.adminGroups, params?.search ?? '', params?.limit ?? 0, params?.offset ?? 0],
    () => dataService.getAdminGroups(params),
    { ...adminQueryConfig, retry: false, ...config },
  );

export const useAdminAgentUsageQuery = (
  params?: AdminUsageParams,
  config?: UseQueryOptions<AdminAgentUsageResponse>,
): QueryObserverResult<AdminAgentUsageResponse> =>
  useQuery<AdminAgentUsageResponse>(
    [QueryKeys.adminAgentUsage, params?.groupId ?? '', params?.days ?? 0, params?.view ?? ''],
    () => dataService.getAdminAgentUsage(params),
    /**
     * Agents are created in a dialog on this page, so a stale list is the failure the
     * user actually hits. Refetching on focus makes a missed invalidation recoverable
     * without a full page reload.
     */
    { ...adminQueryConfig, refetchOnWindowFocus: true, retry: false, ...config },
  );

export const useAdminAgentAnalyticsQuery = (
  params?: AdminUsageParams,
  config?: UseQueryOptions<AdminAnalyticsResponse>,
): QueryObserverResult<AdminAnalyticsResponse> =>
  useQuery<AdminAnalyticsResponse>(
    [
      QueryKeys.adminAgentAnalytics,
      params?.groupId ?? '',
      params?.days ?? 0,
      params?.source ?? '',
      params?.view ?? '',
      params?.agentId ?? '',
    ],
    () => dataService.getAdminAgentAnalytics(params),
    { ...adminQueryConfig, retry: false, ...config },
  );

/** Its own request: the model call behind it must never delay the numbers. */
export const useAdminAgentTopicsQuery = (
  params?: AdminUsageParams,
  config?: UseQueryOptions<AdminTopicsResponse>,
): QueryObserverResult<AdminTopicsResponse> =>
  useQuery<AdminTopicsResponse>(
    [
      QueryKeys.adminAgentTopics,
      params?.groupId ?? '',
      params?.days ?? 0,
      params?.source ?? '',
      params?.view ?? '',
      params?.agentId ?? '',
    ],
    () => dataService.getAdminAgentTopics(params),
    { ...adminQueryConfig, retry: false, staleTime: 5 * 60 * 1000, ...config },
  );

/**
 * Keys on every agent the caller authors or co-runs (every owner's in the Admin view);
 * the dialog and Source filter share it.
 */
export const useAdminApiKeysQuery = (
  view?: AdminDashboardView,
  config?: UseQueryOptions<AdminApiKeysResponse>,
): QueryObserverResult<AdminApiKeysResponse> =>
  useQuery<AdminApiKeysResponse>(
    [QueryKeys.adminApiKeys, view ?? ''],
    () => dataService.getAdminApiKeys({ view }),
    { ...adminQueryConfig, retry: false, ...config },
  );

/**
 * The caller's own panel layout. `retry: false` and a silent failure are deliberate:
 * a display preference must never be able to block the analytics behind it, so the
 * consumer falls back to the default layout when this errors.
 */
export const useAdminDashboardLayoutQuery = (
  config?: UseQueryOptions<AdminDashboardLayoutResponse>,
): QueryObserverResult<AdminDashboardLayoutResponse> =>
  useQuery<AdminDashboardLayoutResponse>(
    [QueryKeys.adminDashboardLayout],
    () => dataService.getAdminDashboardLayout(),
    { ...adminQueryConfig, retry: false, ...config },
  );

/** The caller's own weekly email settings: which agents, which addresses. */
export const useAdminWeeklyDigestQuery = (
  config?: UseQueryOptions<AdminWeeklyDigest>,
): QueryObserverResult<AdminWeeklyDigest> =>
  useQuery<AdminWeeklyDigest>(
    [QueryKeys.adminWeeklyDigest],
    () => dataService.getAdminWeeklyDigest(),
    { ...adminQueryConfig, ...config },
  );

/** Holders of `test:features`. Admins only; the dialog fetches it while open. */
export const useAdminTestersQuery = (
  config?: UseQueryOptions<AdminTestersResponse>,
): QueryObserverResult<AdminTestersResponse> =>
  useQuery<AdminTestersResponse>([QueryKeys.adminTesters], () => dataService.getAdminTesters(), {
    ...adminQueryConfig,
    ...config,
  });

/** Fetched fresh each time the Testing tab opens, so reviewed replies never come back from cache. */
export const useAdminReviewQueueQuery = (
  config?: UseQueryOptions<AdminReviewQueue>,
): QueryObserverResult<AdminReviewQueue> =>
  useQuery<AdminReviewQueue>(
    [QueryKeys.adminReviewQueue],
    () => dataService.getAdminReviewQueue(),
    {
      ...adminQueryConfig,
      cacheTime: 0,
      ...config,
    },
  );

const reviewCardKey = (messageId: string) => [QueryKeys.adminReviewCard, messageId];
const reviewCardOptions = { ...adminQueryConfig, staleTime: Infinity, retry: false } as const;

/** The server makes the rival answer once, so a card never changes and is cached for the session. */
export const useAdminReviewCardQuery = (
  messageId: string | undefined,
): QueryObserverResult<AdminReviewCard> =>
  useQuery<AdminReviewCard>(
    reviewCardKey(messageId ?? ''),
    () => dataService.getAdminReviewCard(messageId as string),
    { ...reviewCardOptions, enabled: !!messageId },
  );

/** Starts the next card's rival answer while the tester reads the current one. */
export const prefetchAdminReviewCard = (queryClient: QueryClient, messageId: string) =>
  queryClient.prefetchQuery(
    reviewCardKey(messageId),
    () => dataService.getAdminReviewCard(messageId),
    reviewCardOptions,
  );

/** Drafts of one production agent, fetched only while its row is expanded. */
export const useAdminAgentDraftsQuery = (
  agentId: string | null,
  config?: UseQueryOptions<AdminAgentDraftsResponse>,
): QueryObserverResult<AdminAgentDraftsResponse> =>
  useQuery<AdminAgentDraftsResponse>(
    [QueryKeys.adminAgentDrafts, agentId ?? ''],
    () => dataService.getAdminAgentDrafts(agentId as string),
    {
      ...adminQueryConfig,
      retry: false,
      ...config,
      enabled: !!agentId && (config?.enabled ?? true),
    },
  );

/** What bringing a draft up to date would do; fetched when the owner opens the update dialog. */
export const useAdminDraftUpdateQuery = (
  agentId: string,
  draftId: string,
  config?: UseQueryOptions<AdminDraftUpdatePreview>,
): QueryObserverResult<AdminDraftUpdatePreview> =>
  useQuery<AdminDraftUpdatePreview>(
    [QueryKeys.adminDraftUpdate, agentId, draftId],
    () => dataService.getAdminDraftUpdate(agentId, draftId),
    { ...adminQueryConfig, retry: false, ...config },
  );

export const useAdminAgentStudentUsageQuery = (
  agentId: string | null | undefined,
  params?: AdminUsageParams,
  config?: UseQueryOptions<AdminAgentStudentUsageResponse>,
): QueryObserverResult<AdminAgentStudentUsageResponse> =>
  useQuery<AdminAgentStudentUsageResponse>(
    [QueryKeys.adminAgentStudentUsage, agentId ?? '', params?.groupId ?? '', params?.days ?? 0],
    () => dataService.getAdminAgentStudentUsage(agentId as string, params),
    {
      ...adminQueryConfig,
      retry: false,
      ...config,
      enabled: !!agentId && (config?.enabled ?? true),
    },
  );

/** The agent's readable conversations, newest first; `userId` narrows to one student. */
export const useAdminAgentConversationsQuery = (
  agentId: string,
  userId: string | undefined,
  enabled: boolean,
): UseInfiniteQueryResult<AdminTranscriptListResponse> =>
  useInfiniteQuery<AdminTranscriptListResponse>(
    [QueryKeys.adminAgentConversations, agentId, userId ?? ''],
    ({ pageParam }: { pageParam?: string }) =>
      dataService.getAdminAgentConversations(agentId, {
        ...(userId ? { userId } : {}),
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    { enabled, retry: false, getNextPageParam: (last) => last.nextCursor ?? undefined },
  );

export const useAdminAgentTranscriptQuery = (
  agentId: string,
  conversationId: string | null,
): QueryObserverResult<AdminTranscriptResponse> =>
  useQuery<AdminTranscriptResponse>(
    [QueryKeys.adminAgentTranscript, agentId, conversationId ?? ''],
    () => dataService.getAdminAgentConversation(agentId, conversationId as string),
    { enabled: conversationId != null, retry: false, refetchOnWindowFocus: false },
  );
