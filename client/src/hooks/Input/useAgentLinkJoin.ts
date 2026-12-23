import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { QueryKeys } from 'librechat-data-provider';
import { joinAgentLink } from '~/data-provider/AgentLinks';

/**
 * When an agent link's agent can't be loaded, tries once to join it through the link
 * ("Anyone with the link can chat"). A join reloads the agent, so the link just works.
 *
 * Returns true once the join is refused (the link is off) or fails, so the caller can show
 * its no-access message. Kept in its own GiesChat file so useQueryParams, shared LibreChat
 * code, gains one call (issue #11).
 */
export default function useAgentLinkJoin(agentId: string, loadFailed: boolean): boolean {
  const queryClient = useQueryClient();
  const tried = useRef('');
  const [refusedId, setRefusedId] = useState('');

  useEffect(() => {
    if (!loadFailed || agentId === '' || tried.current === agentId) {
      return;
    }
    tried.current = agentId;
    const agentKey = [QueryKeys.agent, agentId];
    joinAgentLink(agentId)
      .then(async ({ granted }) => {
        if (!granted) {
          throw new Error('not granted');
        }
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: [QueryKeys.agents], refetchType: 'all' }),
          queryClient.invalidateQueries({ queryKey: agentKey }),
        ]);
        if (queryClient.getQueryState(agentKey)?.status === 'error') {
          throw new Error('still unavailable');
        }
      })
      .catch(() => setRefusedId(agentId));
  }, [agentId, loadFailed, queryClient]);

  return loadFailed && refusedId === agentId;
}
