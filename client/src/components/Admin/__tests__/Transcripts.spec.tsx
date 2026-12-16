import React from 'react';
import { RecoilRoot } from 'recoil';
import download from 'downloadjs';
import userEvent from '@testing-library/user-event';
import { render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/extend-expect';
import type { AdminAgentUsage } from 'librechat-data-provider';
import { TranscriptsSwitch, TranscriptsSection } from '../Transcripts';
import StudentProgressTable from '../StudentProgressTable';

const mockUpdate = jest.fn();
const mockList = jest.fn();
const mockGet = jest.fn();
const mockStudents = jest.fn();

jest.mock('downloadjs', () => jest.fn());
jest.mock('librechat-data-provider', () => {
  const actual = jest.requireActual('librechat-data-provider');
  return {
    ...actual,
    dataService: {
      ...actual.dataService,
      updateAdminAgentTranscripts: (id: string, enabled: boolean) => mockUpdate(id, enabled),
      getAdminAgentConversations: (id: string, params: unknown) => mockList(id, params),
      getAdminAgentConversation: (id: string, conversationId: string) =>
        mockGet(id, conversationId),
      getAdminAgentStudentUsage: (id: string, params: unknown) => mockStudents(id, params),
    },
  };
});

const SINCE = '2027-01-10T09:00:00.000Z';

const agent = (overrides: Partial<AdminAgentUsage> = {}) =>
  ({
    agent_id: 'agent_t',
    name: 'Case interview',
    isAuthor: true,
    isCoAdmin: false,
    isCollaborator: false,
    transcripts: { enabled: true, since: SINCE },
    ...overrides,
  }) as AdminAgentUsage;

const conversation = {
  conversationId: 'c1',
  title: null,
  student: { userId: 'u1', name: 'Sample Student', email: 's@example.edu' },
  createdAt: '2027-01-12T15:58:00.000Z',
  updatedAt: '2027-01-12T16:05:00.000Z',
  messageCount: 2,
  source: 'embed',
  apiKeyName: null,
};

function renderWith(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <RecoilRoot>
      <QueryClientProvider client={client}>{node}</QueryClientProvider>
    </RecoilRoot>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUpdate.mockResolvedValue({ transcripts: null });
  mockList.mockResolvedValue({ conversations: [conversation], nextCursor: null });
  mockGet.mockResolvedValue({
    conversation,
    messages: [
      {
        messageId: 'm1',
        isCreatedByUser: true,
        sender: 'User',
        createdAt: '2027-01-12T15:58:00.000Z',
        text: 'Start the session',
        error: false,
      },
      {
        messageId: 'm2',
        isCreatedByUser: false,
        sender: 'GPT-6 Luna',
        createdAt: '2027-01-12T15:59:00.000Z',
        text: 'Thanks for coming in this early.',
        error: false,
      },
    ],
  });
});

describe('TranscriptsSwitch', () => {
  it('lets the author turn transcripts on', async () => {
    renderWith(<TranscriptsSwitch agent={agent({ transcripts: null })} />);
    const toggle = screen.getByRole('switch', { name: 'Transcripts' });
    expect(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith('agent_t', true));
  });

  it('asks before turning them off, because older conversations stay hidden', async () => {
    renderWith(<TranscriptsSwitch agent={agent({ isAuthor: false, isCoAdmin: true })} />);
    await userEvent.click(screen.getByRole('switch', { name: 'Transcripts' }));
    const dialog = await screen.findByRole('dialog', { name: 'Turn off transcripts?' });
    expect(mockUpdate).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith('agent_t', false));
  });

  it('is not offered to a collaborator', () => {
    renderWith(<TranscriptsSwitch agent={agent({ isAuthor: false, isCollaborator: true })} />);
    expect(screen.queryByRole('switch')).toBeNull();
  });
});

describe('TranscriptsSection', () => {
  it('explains the switch while it is off, and loads nothing', () => {
    renderWith(
      <TranscriptsSection
        agent={agent({ isAuthor: false, isCollaborator: true, transcripts: null })}
        student={null}
        onClearStudent={jest.fn()}
      />,
    );
    expect(
      screen.getByText("Transcripts are off. The agent's author or a co-admin can turn them on."),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    expect(mockList).not.toHaveBeenCalled();
  });

  it('lists conversations and opens one with its times', async () => {
    renderWith(<TranscriptsSection agent={agent()} student={null} onClearStudent={jest.fn()} />);
    const row = (await screen.findByText('Sample Student')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Embedded')).toBeInTheDocument();
    await userEvent.click(within(row).getByRole('button', { name: /Read Sample Student/ }));

    const dialog = await screen.findByRole('dialog', {
      name: 'Sample Student with Case interview',
    });
    expect(await within(dialog).findByText('Thanks for coming in this early.')).toBeInTheDocument();
    expect(within(dialog).getByText('Start the session')).toBeInTheDocument();
    expect(within(dialog).getAllByText(/Case interview ·/)).toHaveLength(1);
    expect(dialog.querySelectorAll('time')).toHaveLength(2);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Download' }));
    const [markdown, filename] = (download as jest.Mock).mock.calls[0];
    expect(markdown).toContain('# Sample Student with Case interview');
    expect(markdown).toContain('**Sample Student** ·');
    expect(markdown).toContain('Thanks for coming in this early.');
    expect(filename).toMatch(/\.md$/);
  });

  it('shows one student when asked, with a way back to everyone', async () => {
    const onClear = jest.fn();
    renderWith(
      <TranscriptsSection
        agent={agent()}
        student={{ userId: 'u1', name: 'Sample Student' }}
        onClearStudent={onClear}
      />,
    );
    await waitFor(() => expect(mockList).toHaveBeenCalledWith('agent_t', { userId: 'u1' }));
    await userEvent.click(screen.getByRole('button', { name: 'Show everyone' }));
    expect(onClear).toHaveBeenCalled();
  });
});

describe('StudentProgressTable with transcripts on', () => {
  it('offers Read on each student', async () => {
    mockStudents.mockResolvedValue({
      agent_id: 'agent_t',
      students: [
        {
          userId: 'u1',
          name: 'Sample Student',
          email: 's@example.edu',
          conversationCount: 2,
          messageCount: 9,
          lastActivity: '2027-01-12T16:05:00.000Z',
        },
      ],
    });
    const onRead = jest.fn();
    renderWith(
      <StudentProgressTable
        agentId="agent_t"
        agentName="Case interview"
        groupId=""
        days={30}
        onRead={onRead}
      />,
    );
    await userEvent.click(
      await screen.findByRole('button', { name: "Read Sample Student's conversations" }),
    );
    expect(onRead).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1' }));
  });
});
