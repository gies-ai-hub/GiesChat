import type { TAgentsMap, TConversation } from 'librechat-data-provider';
import { getDashboardAgent } from '../utils';

const agentsMap = {
  agent_dash: { id: 'agent_dash', name: 'FIN 221 Problem Set Helper', createdVia: 'dashboard' },
  agent_market: { id: 'agent_market', name: 'Career Prep' },
} as unknown as TAgentsMap;

const convo = (agent_id?: string) => ({ conversationId: 'c1', agent_id }) as TConversation;

it('treats a dashboard-built agent as an agent chat', () => {
  expect(getDashboardAgent(convo('agent_dash'), agentsMap)?.name).toBe(
    'FIN 221 Problem Set Helper',
  );
});

it('treats marketplace agents, plain model chats and unknown agents as general chats', () => {
  expect(getDashboardAgent(convo('agent_market'), agentsMap)).toBeUndefined();
  expect(
    getDashboardAgent(convo('Azure OpenAI__gpt-6-luna___GPT-6 Luna'), agentsMap),
  ).toBeUndefined();
  expect(getDashboardAgent(convo('agent_deleted'), agentsMap)).toBeUndefined();
  expect(getDashboardAgent(convo(), undefined)).toBeUndefined();
});
