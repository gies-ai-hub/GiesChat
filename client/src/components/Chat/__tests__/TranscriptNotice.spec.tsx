import { render, renderHook, screen } from '@testing-library/react';
import type { Agent, TConversation } from 'librechat-data-provider';
import TranscriptNotice, {
  TRANSCRIPT_NOTICE_ID,
  useTranscriptNoticeShown,
} from '../TranscriptNotice';

const mockEnglish = jest.requireActual('~/locales/en/translation.json') as Record<string, string>;
const mockAgents: Record<string, Partial<Agent>> = {};

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => mockEnglish[key] ?? key,
  useConversationAgent: jest.requireActual('~/hooks/Agents/useAgentModelLock').useConversationAgent,
}));
jest.mock('~/Providers', () => ({
  useChatContext: () => ({ conversation: { endpoint: 'agents', agent_id: 'agent_t' } }),
  useAgentsMapContext: () => mockAgents,
}));
jest.mock('~/data-provider', () => ({
  useGetAgentByIdQuery: () => ({ data: undefined }),
  useGetStartupConfig: () => ({ data: undefined }),
}));

const NOTICE = 'Your instructor can read this conversation.';

describe('TranscriptNotice', () => {
  it('tells the student while transcripts are on', () => {
    mockAgents.agent_t = { id: 'agent_t', model: 'gpt-6-luna', transcripts: { enabled: true } };
    render(<TranscriptNotice />);
    const notice = screen.getByText(NOTICE);
    expect(notice.closest('[role="status"], [aria-live], output')).toBeNull();
  });

  it('says nothing while they are off', () => {
    mockAgents.agent_t = { id: 'agent_t', model: 'gpt-6-luna' };
    const { container } = render(<TranscriptNotice />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('TranscriptNotice and the chat text box (WCAG 3.3.2)', () => {
  const conversation = { endpoint: 'agents', agent_id: 'agent_t' } as TConversation;

  it('carries the id the text box points to', () => {
    mockAgents.agent_t = { id: 'agent_t', model: 'gpt-6-luna', transcripts: { enabled: true } };
    render(<TranscriptNotice />);
    expect(screen.getByText(NOTICE)).toHaveAttribute('id', TRANSCRIPT_NOTICE_ID);
  });

  it('tells the text box when the notice shows', () => {
    mockAgents.agent_t = { id: 'agent_t', model: 'gpt-6-luna', transcripts: { enabled: true } };
    const { result } = renderHook(() => useTranscriptNoticeShown(conversation));
    expect(result.current).toBe(true);
  });

  it('tells the text box when it does not', () => {
    mockAgents.agent_t = { id: 'agent_t', model: 'gpt-6-luna' };
    const { result } = renderHook(() => useTranscriptNoticeShown(conversation));
    expect(result.current).toBe(false);
  });
});
