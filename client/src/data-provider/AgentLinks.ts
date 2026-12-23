import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiBaseUrl, request } from 'librechat-data-provider';
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query';

/** "Anyone with the link can chat": the server side is `api/server/routes/agentLinks.js`. */
export type AgentLinkAccess = { enabled: boolean; joinedCount: number };

const url = (agentId: string, suffix = '') =>
  `${apiBaseUrl()}/api/agent-links/${encodeURIComponent(agentId)}${suffix}`;
const queryKey = (agentId: string) => ['agentLinkAccess', agentId];

/** The owner's view of the switch. Anyone else gets a 403, so the switch stays hidden. */
export const useAgentLinkAccessQuery = (agentId: string): UseQueryResult<AgentLinkAccess> =>
  useQuery<AgentLinkAccess>(queryKey(agentId), () => request.get(url(agentId)), {
    enabled: agentId !== '',
    retry: false,
    refetchOnWindowFocus: false,
  });

export const useSetAgentLinkAccessMutation = (
  agentId: string,
): UseMutationResult<AgentLinkAccess, unknown, boolean> => {
  const queryClient = useQueryClient();
  return useMutation(
    (enabled: boolean) => request.put(url(agentId), { enabled }) as Promise<AgentLinkAccess>,
    { onSuccess: (data) => queryClient.setQueryData(queryKey(agentId), data) },
  );
};

/** Joins the agent through its link. Rejects when the link is off. */
export const joinAgentLink = (agentId: string): Promise<{ granted: boolean }> =>
  request.post(url(agentId, '/join'));
