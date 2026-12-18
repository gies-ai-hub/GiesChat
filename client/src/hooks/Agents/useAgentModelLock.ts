import { useMemo } from 'react';
import { isAgentsEndpoint } from 'librechat-data-provider';
import type { Agent, TModelSpec, TConversation } from 'librechat-data-provider';
import { AUTO_PROVIDER, getModelLabel } from '~/components/SidePanel/Agents/ModelCards';
import { useGetAgentByIdQuery, useGetStartupConfig } from '~/data-provider';
import { useAgentsMapContext } from '~/Providers';
import useLocalize from '~/hooks/useLocalize';

/** The dashboard stamps every agent it builds; those run the model the professor chose. */
const DASHBOARD = 'dashboard';

/** Whether the server picks this agent's model per message. */
export const isAutoAgent = (agent: Agent | undefined): boolean =>
  agent?.autoModel === true && agent.provider === AUTO_PROVIDER;

/** The label a locked badge shows for this agent, or null when the user picks the model. */
export function modelLockLabel(
  agent: Agent | undefined,
  specs: TModelSpec[] | undefined,
  autoLabel = 'Auto',
): string | null {
  if (agent?.createdVia !== DASHBOARD || agent.model == null) {
    return null;
  }
  return isAutoAgent(agent) ? autoLabel : getModelLabel(specs, agent.provider, agent.model);
}

export type ModelLock = { label: string; auto: boolean };

/** The conversation's agent: from the agents list, or fetched when the list lacks it. */
export function useConversationAgent(conversation?: TConversation | null): Agent | undefined {
  const agentsMap = useAgentsMapContext();
  const agentId = conversation?.agent_id ?? '';
  const mapped = agentsMap?.[agentId];
  const needsFetch =
    isAgentsEndpoint(conversation?.endpoint) && agentId !== '' && mapped?.model == null;
  const { data: fetched } = useGetAgentByIdQuery(agentId, { enabled: needsFetch });
  return mapped?.model != null ? mapped : fetched;
}

/**
 * The display name of a class-dashboard agent's model, or null when the model is the
 * user's to pick. The chat shows it in place of the model selector so a student sees
 * what they are talking to and cannot move the conversation off it.
 */
export default function useAgentModelLock(conversation?: TConversation | null): ModelLock | null {
  const localize = useLocalize();
  const { data: startupConfig } = useGetStartupConfig();
  const agent = useConversationAgent(conversation);

  return useMemo(() => {
    const label = modelLockLabel(
      agent,
      startupConfig?.modelSpecs?.list,
      localize('com_ui_model_auto'),
    );
    return label == null ? null : { label, auto: isAutoAgent(agent) };
  }, [agent, startupConfig, localize]);
}
