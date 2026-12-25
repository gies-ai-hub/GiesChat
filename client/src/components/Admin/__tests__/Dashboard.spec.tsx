import React from 'react';
import { RecoilRoot } from 'recoil';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/extend-expect';
import type {
  AdminAgentUsageResponse,
  AdminGroupListResponse,
  AdminAnalyticsResponse,
  AdminAgentStudentUsageResponse,
} from 'librechat-data-provider';
import AdminDashboard from '../Dashboard';

const mockGetAdminEffectiveCapabilities = jest.fn();
const mockGetAdminGroups = jest.fn();
const mockGetAdminAgentUsage = jest.fn();
const mockGetAdminAgentStudentUsage = jest.fn();
const mockGetAdminAgentAnalytics = jest.fn();
const mockGetAdminApiKeys = jest.fn();
const mockRevokeAdminApiKey = jest.fn();
const mockGetAgentById = jest.fn();
const mockDeleteAgent = jest.fn();
const mockGetAdminAgentDrafts = jest.fn();
const mockOpenAdminAgentDraft = jest.fn();
const mockOpenAdminAgentChat = jest.fn();
const mockUpdateTranscripts = jest.fn();

jest.mock('librechat-data-provider', () => {
  const actual = jest.requireActual('librechat-data-provider');
  return {
    ...actual,
    dataService: {
      ...actual.dataService,
      getAdminEffectiveCapabilities: () => mockGetAdminEffectiveCapabilities(),
      getAdminGroups: () => mockGetAdminGroups(),
      getAdminAgentUsage: (params?: unknown) => mockGetAdminAgentUsage(params),
      getAdminAgentStudentUsage: () => mockGetAdminAgentStudentUsage(),
      getAdminAgentAnalytics: (params?: unknown) => mockGetAdminAgentAnalytics(params),
      getAdminApiKeys: () => mockGetAdminApiKeys(),
      revokeAdminApiKey: (keyId: string) => mockRevokeAdminApiKey(keyId),
      getAgentCategories: () => Promise.resolve([{ value: 'course', label: 'Course' }]),
      getAgentById: () => mockGetAgentById(),
      deleteAgent: (body: unknown) => mockDeleteAgent(body),
      getAdminAgentDrafts: (id: string) => mockGetAdminAgentDrafts(id),
      openAdminAgentDraft: (id: string) => mockOpenAdminAgentDraft(id),
      openAdminAgentChat: (id: string) => mockOpenAdminAgentChat(id),
      updateAdminAgentTranscripts: (id: string, enabled: boolean) =>
        mockUpdateTranscripts(id, enabled),
      getAdminWeeklyDigest: () => Promise.resolve({ agentIds: [], emails: [] }),
    },
  };
});

jest.mock('~/components/Sharing/GenericGrantAccessDialog', () => ({
  __esModule: true,
  default: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));

/**
 * The real builder pulls in the whole agent-panel provider tree; only its presence
 * matters here. The button stands in for a successful create so the `onAgentCreated`
 * wiring can be exercised without the real mutation.
 */
jest.mock('~/components/SidePanel/Agents/AgentPanelSwitch', () => ({
  __esModule: true,
  default: ({
    onAgentCreated,
    onUnsavedChange,
    createdVia,
    initialAgentId,
    hideAgentSelect,
    renderTranscripts,
  }: {
    onAgentCreated?: (agentId: string) => void;
    onUnsavedChange?: (unsaved: Record<string, boolean | number> | null) => void;
    createdVia?: string;
    initialAgentId?: string;
    hideAgentSelect?: boolean;
    renderTranscripts?: (agentId: string, labelClass: string) => React.ReactNode;
  }) => (
    <div
      data-testid="agent-panel-switch"
      data-created-via={createdVia}
      data-initial-agent-id={initialAgentId}
      data-hide-agent-select={String(hideAgentSelect === true)}
    >
      <button
        type="button"
        data-testid="simulate-create"
        onClick={() => onAgentCreated?.('agent_new')}
      />
      {renderTranscripts?.(initialAgentId ?? '', '')}
      <button
        type="button"
        data-testid="simulate-unsaved"
        onClick={() =>
          onUnsavedChange?.({ instructions: true, fields: false, documents: 2, websites: 0 })
        }
      />
    </div>
  ),
}));

/** Mocked at the leaf, not the `~/hooks` barrel — mocking the barrel deadlocks its circular requires. */
const mockUseHasAccess = jest.fn();
jest.mock('~/hooks/Roles/useHasAccess', () => ({
  __esModule: true,
  default: () => mockUseHasAccess(),
}));

const forbidden = () =>
  Promise.reject({ isAxiosError: true, response: { status: 403 }, message: 'Forbidden' });

const serverError = () =>
  Promise.reject({ isAxiosError: true, response: { status: 500 }, message: 'Server error' });

/** What a professor actually holds: the dashboard reads usage AND class rosters. */
const professorCapabilities = ['access:admin', 'read:usage', 'read:groups'];

const groups: AdminGroupListResponse = {
  groups: [{ _id: 'group-1', name: 'BADM 350' }],
  total: 1,
  limit: 200,
  offset: 0,
};

const agentUsage: AdminAgentUsageResponse = {
  agents: [
    {
      agent_id: 'agent_1',
      name: 'Case Study Coach',
      description: 'Walks students through Harvard-style cases.',
      avatar: null,
      category: 'course',
      course: 'BADM 350',
      conversationCount: 12,
      userCount: 4,
      messageCount: 96,
      lastActivity: '2026-07-20T10:00:00.000Z',
      canDelete: true,
      embed: null,
      version: 7,
      isAuthor: true,
      isCoAdmin: false,
      isCollaborator: false,
      draftCount: 0,
      owner: null,
    },
  ],
};

const studentUsage: AdminAgentStudentUsageResponse = {
  agent_id: 'agent_1',
  students: [
    {
      userId: 'user-1',
      name: 'Active Student',
      email: 'active@illinois.edu',
      conversationCount: 3,
      messageCount: 21,
      lastActivity: '2026-07-20T10:00:00.000Z',
    },
    {
      userId: 'user-2',
      name: 'Quiet Student',
      email: 'quiet@illinois.edu',
      conversationCount: 0,
      messageCount: 0,
      lastActivity: null,
    },
  ],
};

const analytics: AdminAnalyticsResponse = {
  activeStudents: 4,
  enrolledStudents: 9,
  conversationCount: 12,
  medianTurns: 3,
  returnRate: 0.5,
  dailyActivity: [{ date: '2026-07-20', conversationCount: 12 }],
  reachBuckets: [
    { label: '1', count: 2 },
    { label: '2–4', count: 2 },
    { label: '5–9', count: 0 },
    { label: '10+', count: 0 },
  ],
  depthBuckets: [
    { label: '1', count: 3 },
    { label: '2', count: 4 },
    { label: '3', count: 3 },
    { label: '4–5', count: 2 },
    { label: '6–9', count: 0 },
    { label: '10+', count: 0 },
  ],
  oneTurnShare: 0.25,
  errorRate: 0,
};

const emptyAnalytics: AdminAnalyticsResponse = {
  activeStudents: 0,
  enrolledStudents: 0,
  conversationCount: 0,
  medianTurns: 0,
  returnRate: 0,
  dailyActivity: [],
  reachBuckets: [],
  depthBuckets: [],
  oneTurnShare: 0,
  errorRate: 0,
};

const ChatLocation = () => {
  const location = useLocation();
  return <div data-testid="chat-location">{location.pathname + location.search}</div>;
};

const siteKey = {
  id: 'k1',
  agentId: 'agent_1',
  name: 'BADM 350 site',
  keyPrefix: 'sk-abcde',
  audience: '11111111-2222-3333-4444-555555555555',
  lastUsedAt: null,
  requestCount: 0,
  createdAt: '2026-10-24T12:00:00.000Z',
};

/** Stand-ins for the browser's back button and the sidebar's dashboard link. */
const HistoryControls = () => {
  const navigate = useNavigate();
  return (
    <>
      <button type="button" data-testid="browser-back" onClick={() => navigate(-1)} />
      <button type="button" data-testid="sidebar-admin" onClick={() => navigate('/admin')} />
    </>
  );
};

const renderDashboard = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <RecoilRoot>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/admin']}>
          <HistoryControls />
          <Routes>
            <Route path="/admin" element={<AdminDashboard />} />
            <Route path="/c/new" element={<ChatLocation />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </RecoilRoot>,
  );
};

describe('AdminDashboard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseHasAccess.mockReturnValue(true);
    mockGetAdminEffectiveCapabilities.mockResolvedValue({ capabilities: professorCapabilities });
    mockGetAdminGroups.mockResolvedValue(groups);
    mockGetAdminAgentUsage.mockResolvedValue(agentUsage);
    mockGetAdminAgentStudentUsage.mockResolvedValue(studentUsage);
    mockGetAdminAgentAnalytics.mockResolvedValue(analytics);
    mockGetAdminApiKeys.mockResolvedValue({ keys: [siteKey] });
    mockGetAgentById.mockResolvedValue({ _id: 'db-id-1', id: 'agent_1', name: 'Case Study Coach' });
    mockDeleteAgent.mockResolvedValue(undefined);
  });

  it('opens the agent builder inline without leaving the dashboard', async () => {
    renderDashboard();
    const build = await screen.findByRole('button', { name: /build an agent/i });
    await userEvent.click(build);
    /**
     * Asserts the builder actually renders, not merely that a handler fired. The first
     * implementation navigated to /c/new and preselected the agent-builder side panel,
     * which the unified sidebar filters out — so the click silently did nothing.
     */
    expect(await screen.findByTestId('agent-panel-switch')).toBeInTheDocument();
    /** The modal aria-hides the page behind it, so "never left" is proved on close. */
    await userEvent.keyboard('{Escape}');
    expect(await screen.findByRole('heading', { name: /agent dashboard/i })).toBeInTheDocument();
  });

  /**
   * The builder never closes itself, so before this the new agent sat behind an open
   * dialog and the list never refreshed — the usage query opts out of refetch-on-mount,
   * making a full page reload the only recovery.
   */
  /**
   * The usage endpoint lists only agents carrying this stamp, so a builder opened here
   * that failed to pass it would create agents invisible to the dashboard that made them.
   */
  it('stamps agents built here so the usage endpoint will list them', async () => {
    renderDashboard();

    await userEvent.click(await screen.findByRole('button', { name: /build an agent/i }));

    expect(await screen.findByTestId('agent-panel-switch')).toHaveAttribute(
      'data-created-via',
      'dashboard',
    );
  });

  it('closes the builder and refetches usage when an agent is created', async () => {
    renderDashboard();

    await userEvent.click(await screen.findByRole('button', { name: /build an agent/i }));
    await screen.findByTestId('agent-panel-switch');
    const callsBefore = mockGetAdminAgentUsage.mock.calls.length;

    await userEvent.click(screen.getByTestId('simulate-create'));

    await waitFor(() => expect(screen.queryByTestId('agent-panel-switch')).not.toBeInTheDocument());
    await waitFor(() =>
      expect(mockGetAdminAgentUsage.mock.calls.length).toBeGreaterThan(callsBefore),
    );
  });

  it('refetches usage when the builder closes so a new agent shows up', async () => {
    renderDashboard();
    await userEvent.click(await screen.findByRole('button', { name: /build an agent/i }));
    await screen.findByTestId('agent-panel-switch');
    const callsBefore = mockGetAdminAgentUsage.mock.calls.length;
    await userEvent.keyboard('{Escape}');
    await waitFor(() =>
      expect(mockGetAdminAgentUsage.mock.calls.length).toBeGreaterThan(callsBefore),
    );
  });

  describe('unsaved work in the builder', () => {
    it('asks before Escape discards it, and closes straight away when there is none', async () => {
      renderDashboard();
      await userEvent.click(await screen.findByRole('button', { name: /build an agent/i }));
      await userEvent.click(await screen.findByTestId('simulate-unsaved'));

      await userEvent.keyboard('{Escape}');

      const confirm = await screen.findByRole('alertdialog', { name: 'Discard this agent?' });
      expect(confirm).toHaveTextContent(
        "You have prompt edits and 2 documents that aren't saved yet.",
      );
      await waitFor(() =>
        expect(within(confirm).getByRole('button', { name: 'Keep editing' })).toHaveFocus(),
      );

      await userEvent.click(within(confirm).getByRole('button', { name: 'Keep editing' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
      expect(screen.getByTestId('agent-panel-switch')).toBeInTheDocument();

      await userEvent.keyboard('{Escape}');
      await userEvent.click(await screen.findByRole('button', { name: 'Discard' }));
      await waitFor(() =>
        expect(screen.queryByTestId('agent-panel-switch')).not.toBeInTheDocument(),
      );

      await userEvent.click(screen.getByRole('button', { name: /build an agent/i }));
      await screen.findByTestId('agent-panel-switch');
      await userEvent.keyboard('{Escape}');
      await waitFor(() =>
        expect(screen.queryByTestId('agent-panel-switch')).not.toBeInTheDocument(),
      );
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });

    it('names unsaved changes, not a new agent, in the edit dialog', async () => {
      renderDashboard();
      await userEvent.click(await screen.findByRole('button', { name: 'Edit Case Study Coach' }));
      await userEvent.click(await screen.findByTestId('simulate-unsaved'));

      await userEvent.keyboard('{Escape}');

      expect(
        await screen.findByRole('alertdialog', { name: 'Discard your changes?' }),
      ).toBeInTheDocument();
    });
  });

  /** The control that opened or left an agent unmounts, which used to drop focus to <body>. */
  it('moves focus to the student heading on open and back to the agent on return', async () => {
    renderDashboard();
    await userEvent.click(
      await screen.findByRole('button', { name: 'View student progress for Case Study Coach' }),
    );

    const heading = await screen.findByRole('heading', { name: /Student progress/ });
    await waitFor(() => expect(heading).toHaveFocus());

    await userEvent.click(screen.getByRole('button', { name: 'Back to all agents' }));

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'View student progress for Case Study Coach' }),
      ).toHaveFocus(),
    );
  });

  it('keeps the Transcripts switch in the builder, not the toolbar', async () => {
    renderDashboard();
    await userEvent.click(await screen.findByRole('button', { name: 'Case Study Coach' }));
    const section = await screen.findByRole('region', { name: 'Transcripts' });
    expect(screen.queryByRole('switch')).toBeNull();

    await userEvent.click(within(section).getByRole('button', { name: 'Edit Case Study Coach' }));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByRole('switch', { name: "Let instructors read students' conversations" }),
    ).not.toBeChecked();
  });

  it('turns transcripts on for a new agent when it is created', async () => {
    mockUpdateTranscripts.mockResolvedValue({
      transcripts: { enabled: true, since: '2026-12-16T23:00:00.000Z' },
    });
    renderDashboard();
    await userEvent.click(await screen.findByRole('button', { name: /build an agent/i }));
    await userEvent.click(
      await screen.findByRole('switch', { name: "Let instructors read students' conversations" }),
    );
    expect(mockUpdateTranscripts).not.toHaveBeenCalled();

    await userEvent.click(screen.getByTestId('simulate-create'));
    await waitFor(() => expect(mockUpdateTranscripts).toHaveBeenCalledWith('agent_new', true));
  });

  it('opens a chat with the agent from its row and from the selected-agent toolbar', async () => {
    renderDashboard();
    const rowButton = await screen.findByRole('button', {
      name: /open case study coach in chat/i,
    });
    await userEvent.click(rowButton);
    expect(await screen.findByTestId('chat-location')).toHaveTextContent('/c/new?agent_id=agent_1');
  });

  it('hides the build button from a professor without create permission', async () => {
    mockUseHasAccess.mockReturnValue(false);
    renderDashboard();
    await screen.findByRole('heading', { name: 'Your agents' });
    expect(screen.queryByRole('button', { name: /build an agent/i })).not.toBeInTheDocument();
  });

  /**
   * The dashboard is open to every signed-in user; each sees only their own agents, which
   * the server scopes. Only the class list needs `read:groups`, so it is not asked for.
   */
  it.each<[string, string[]]>([
    ['no capabilities at all', []],
    ['access:admin alone', ['access:admin']],
    ['read:usage but not read:groups', ['access:admin', 'read:usage']],
  ])('opens for a user holding %s, without the class list', async (_label, capabilities) => {
    mockGetAdminEffectiveCapabilities.mockResolvedValue({ capabilities });
    renderDashboard();

    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(mockGetAdminAgentUsage).toHaveBeenCalled();
    expect(mockGetAdminGroups).not.toHaveBeenCalled();
  });

  it('still opens when the capability check is refused', async () => {
    mockGetAdminEffectiveCapabilities.mockImplementation(forbidden);
    renderDashboard();

    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(mockGetAdminGroups).not.toHaveBeenCalled();
  });

  it('admits a professor granted manage:groups, which implies read:groups', async () => {
    mockGetAdminEffectiveCapabilities.mockResolvedValue({
      capabilities: ['access:admin', 'read:usage', 'manage:groups'],
    });
    renderDashboard();

    expect(await screen.findByRole('table')).toBeInTheDocument();
  });

  it('warns that the class list is truncated when the server reports more', async () => {
    mockGetAdminGroups.mockResolvedValue({ ...groups, total: 412 });
    renderDashboard();

    expect(await screen.findByText(/Showing the first 1 of 412 classes/)).toBeInTheDocument();
  });

  it('shows no truncation warning when every class is listed', async () => {
    renderDashboard();
    await screen.findByRole('table');

    expect(screen.queryByText(/Showing the first/)).not.toBeInTheDocument();
  });

  describe('Admin tab', () => {
    const othersAgent = {
      ...agentUsage.agents[0],
      agent_id: 'agent_dana',
      name: 'ACCY 502A Audit Tutor',
      owner: { id: 'user-dana', name: 'Dana Whitfield', email: 'dwhitfld@illinois.edu' },
    };

    beforeEach(() => {
      mockGetAdminAgentUsage.mockImplementation(async (params?: { view?: string }) =>
        params?.view === 'admin' ? { agents: [othersAgent] } : agentUsage,
      );
    });

    it('opens someone else’s agent in chat after asking the server for viewer access', async () => {
      mockGetAdminEffectiveCapabilities.mockResolvedValue({
        capabilities: [...professorCapabilities, 'manage:agents'],
      });
      mockOpenAdminAgentChat.mockResolvedValue({ granted: true });
      renderDashboard();

      await userEvent.click(await screen.findByRole('tab', { name: /admin/i }));
      await userEvent.click(
        await screen.findByRole('button', { name: 'Open ACCY 502A Audit Tutor in chat' }),
      );

      expect(mockOpenAdminAgentChat).toHaveBeenCalledWith('agent_dana');
      expect(await screen.findByTestId('chat-location')).toHaveTextContent(
        '/c/new?agent_id=agent_dana',
      );
    });

    it('is not offered without manage:agents', async () => {
      renderDashboard();

      expect(await screen.findByRole('table')).toBeInTheDocument();
      expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
      expect(mockGetAdminAgentUsage).not.toHaveBeenCalledWith(
        expect.objectContaining({ view: 'admin' }),
      );
    });

    it('lists every owner’s agents with an Owner column, and edits them with a warning', async () => {
      mockGetAdminEffectiveCapabilities.mockResolvedValue({
        capabilities: [...professorCapabilities, 'manage:agents'],
      });
      renderDashboard();

      await userEvent.click(await screen.findByRole('tab', { name: /admin/i }));

      expect(await screen.findByText('Dana Whitfield')).toBeInTheDocument();
      expect(mockGetAdminAgentUsage).toHaveBeenCalledWith(
        expect.objectContaining({ view: 'admin' }),
      );
      expect(mockGetAdminAgentAnalytics).toHaveBeenCalledWith(
        expect.objectContaining({ view: 'admin' }),
      );
      expect(screen.getByRole('tab', { name: /admin/i })).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByRole('columnheader', { name: 'Owner' })).toBeInTheDocument();
      expect(screen.queryByRole('columnheader', { name: 'Status' })).not.toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Open ACCY 502A Audit Tutor in chat' }),
      ).toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'Edit ACCY 502A Audit Tutor' }));

      expect(await screen.findByRole('note')).toHaveTextContent(
        "You're editing Dana Whitfield's agent as an admin.",
      );
    });

    it('keeps the tab while drilling into an agent, so back returns to the Admin list', async () => {
      mockGetAdminEffectiveCapabilities.mockResolvedValue({
        capabilities: [...professorCapabilities, 'manage:agents'],
      });
      renderDashboard();

      await userEvent.click(await screen.findByRole('tab', { name: /admin/i }));
      await userEvent.click(
        await screen.findByRole('button', { name: /student progress for ACCY 502A/i }),
      );

      expect(await screen.findByText(/Built by Dana Whitfield/)).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: /back/i }));
      expect(await screen.findByText('Dana Whitfield')).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /admin/i })).toHaveAttribute('aria-selected', 'true');
    });
  });

  it('renders agent usage once the data resolves', async () => {
    renderDashboard();
    expect(document.title).toBe('Agent dashboard | GiesChat');

    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /View student progress for Case Study Coach/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Conversations' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '96' })).toBeInTheDocument();
  });

  /**
   * DELETE is a separate permission bit from the EDIT that puts an agent in the dashboard's
   * scope, so the server reports `canDelete` per row. Rendering the control off anything else
   * hands the professor a button that comes back 403.
   */
  it('deletes an agent only after the confirm step, then refetches usage', async () => {
    renderDashboard();
    await userEvent.click(await screen.findByRole('button', { name: /Delete Case Study Coach/ }));
    expect(mockDeleteAgent).not.toHaveBeenCalled();

    await userEvent.click(await screen.findByRole('button', { name: /^Delete$/ }));
    await waitFor(() => expect(mockDeleteAgent).toHaveBeenCalledWith({ agent_id: 'agent_1' }));
    await waitFor(() => expect(mockGetAdminAgentUsage.mock.calls.length).toBeGreaterThan(1));
  });

  it('moves focus to the agents heading once the deleted agent leaves the list', async () => {
    const other = { ...agentUsage.agents[0], agent_id: 'agent_2', name: 'Exam Prep Tutor' };
    mockGetAdminAgentUsage.mockResolvedValue({ agents: [agentUsage.agents[0], other] });
    renderDashboard();
    await userEvent.click(await screen.findByRole('button', { name: /Delete Case Study Coach/ }));
    mockGetAdminAgentUsage.mockResolvedValue({ agents: [other] });
    await userEvent.click(await screen.findByRole('button', { name: /^Delete$/ }));

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Delete Case Study Coach/ })).toBeNull(),
    );
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Your agents' })).toHaveFocus());
  });

  it('hides the delete control for an agent the caller cannot delete', async () => {
    mockGetAdminAgentUsage.mockResolvedValue({
      agents: [{ ...agentUsage.agents[0], canDelete: false }],
    });
    renderDashboard();

    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Delete Case Study Coach/ }),
    ).not.toBeInTheDocument();
  });

  it('renders an empty state when the professor has no agents', async () => {
    mockGetAdminAgentUsage.mockResolvedValue({ agents: [] });
    renderDashboard();

    expect(await screen.findByText(/No agents yet/)).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('renders an error state with a retry when agent usage fails', async () => {
    mockGetAdminAgentUsage.mockImplementation(serverError);
    renderDashboard();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("Couldn't load agent activity.");

    mockGetAdminAgentUsage.mockResolvedValue(agentUsage);
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('table')).toBeInTheDocument();
  });

  describe('agent API', () => {
    /** The API access dialog loads its coding-agent skill from /docs when it opens. */
    beforeAll(() => {
      global.fetch = jest.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve('') });
    });

    it('filters analytics by one API key', async () => {
      renderDashboard();
      await screen.findByRole('table');

      await userEvent.click(screen.getByTestId('admin-source-select'));
      await userEvent.click(await screen.findByRole('option', { name: 'API: BADM 350 site' }));

      await waitFor(() =>
        expect(mockGetAdminAgentAnalytics).toHaveBeenLastCalledWith(
          expect.objectContaining({ source: 'k1' }),
        ),
      );
    });

    it('opens API access from the agent row for its author', async () => {
      renderDashboard();
      await userEvent.click(
        await within(await screen.findByRole('table')).findByRole('button', {
          name: 'API access for Case Study Coach',
        }),
      );
      expect(
        await screen.findByRole('heading', { name: 'API access: Case Study Coach' }),
      ).toBeInTheDocument();
    });

    it('hides API access from a collaborator', async () => {
      mockGetAdminAgentUsage.mockResolvedValue({
        agents: [{ ...agentUsage.agents[0], isAuthor: false, isCollaborator: true }],
      });
      renderDashboard();
      await screen.findByRole('table');
      expect(
        within(screen.getByRole('table')).queryByRole('button', {
          name: 'API access for Case Study Coach',
        }),
      ).not.toBeInTheDocument();
    });

    it('labels every row with the caller role', async () => {
      const base = { ...agentUsage.agents[0], isAuthor: false };
      mockGetAdminAgentUsage.mockResolvedValue({
        agents: [
          { ...base, agent_id: 'a1', name: 'Owned', isAuthor: true },
          { ...base, agent_id: 'a2', name: 'Run together', isCoAdmin: true },
          { ...base, agent_id: 'a3', name: 'Drafting', isCollaborator: true },
          { ...base, agent_id: 'a4', name: 'Shared' },
        ],
      });
      renderDashboard();
      const rows = within(await screen.findByRole('table'))
        .getAllByRole('row')
        .slice(1);
      expect(rows.map((row) => within(row).getAllByRole('cell')[2].textContent)).toEqual([
        expect.stringContaining('Owner'),
        expect.stringContaining('Co-admin'),
        expect.stringContaining('Collaborator'),
        expect.stringContaining('Editor'),
      ]);
    });

    it('falls back to every source when the selected key is revoked', async () => {
      mockRevokeAdminApiKey.mockResolvedValue({ deleted: true });
      renderDashboard();
      await screen.findByRole('table');
      await userEvent.click(screen.getByTestId('admin-source-select'));
      await userEvent.click(await screen.findByRole('option', { name: 'API: BADM 350 site' }));

      await userEvent.click(
        within(screen.getByRole('table')).getByRole('button', {
          name: 'API access for Case Study Coach',
        }),
      );
      const revokeButton = await screen.findByRole('button', { name: 'Revoke key BADM 350 site' });
      mockGetAdminApiKeys.mockResolvedValue({ keys: [] });
      await userEvent.click(revokeButton);
      await userEvent.click(screen.getByRole('button', { name: 'Revoke key' }));

      await waitFor(() =>
        expect(mockGetAdminAgentAnalytics).toHaveBeenLastCalledWith(
          expect.not.objectContaining({ source: expect.anything() }),
        ),
      );
    });
  });

  it('narrows the analytics to one picked agent and names it in the heading', async () => {
    mockGetAdminAgentUsage.mockResolvedValue({
      agents: [
        agentUsage.agents[0],
        { ...agentUsage.agents[0], agent_id: 'agent_2', name: 'Exam Prep Tutor' },
      ],
    });
    renderDashboard();
    await screen.findByRole('table');

    const picker = screen.getByRole('combobox', { name: 'Agent' });
    await userEvent.click(picker);
    const list = await screen.findByRole('listbox', { name: 'Agent' });
    await userEvent.click(within(list).getByRole('option', { name: 'Exam Prep Tutor' }));

    await waitFor(() =>
      expect(mockGetAdminAgentAnalytics).toHaveBeenLastCalledWith(
        expect.objectContaining({ agentId: 'agent_2' }),
      ),
    );
    expect(
      screen.getByRole('heading', { name: 'How the class is using Exam Prep Tutor' }),
    ).toBeInTheDocument();
  });

  it('defaults to an unfiltered 30-day window and filters usage by the selected class', async () => {
    renderDashboard();
    await screen.findByRole('table');

    expect(mockGetAdminAgentUsage).toHaveBeenCalledWith({ days: 30 });
    expect(screen.getAllByText('All classes').length).toBeGreaterThan(0);

    await userEvent.click(screen.getByTestId('admin-class-select'));
    await userEvent.click(await screen.findByRole('option', { name: 'BADM 350' }));

    await waitFor(() =>
      expect(mockGetAdminAgentUsage).toHaveBeenCalledWith({ days: 30, groupId: 'group-1' }),
    );
  });

  it('drills into student progress and flags students with no activity', async () => {
    renderDashboard();

    await userEvent.click(
      await screen.findByRole('button', { name: /View student progress for Case Study Coach/ }),
    );

    expect(await screen.findByText(/Student progress/)).toBeInTheDocument();
    expect(
      screen.getByText('1 of 2 students have no activity in this window.'),
    ).toBeInTheDocument();
    expect(screen.getByText('No activity')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'quiet@illinois.edu' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Share with class' })).toBeInTheDocument();
  });

  it('sorts the student table when a column header is activated', async () => {
    renderDashboard();

    await userEvent.click(
      await screen.findByRole('button', { name: /View student progress for Case Study Coach/ }),
    );
    await screen.findByText(/Student progress/);

    const messagesHeader = () => screen.getByRole('columnheader', { name: /Messages/ });
    expect(messagesHeader()).toHaveAttribute('aria-sort', 'none');

    await userEvent.click(screen.getByRole('button', { name: /Messages/ }));

    await waitFor(() => expect(messagesHeader()).toHaveAttribute('aria-sort', 'descending'));
    const rowNames = screen
      .getAllByRole('row')
      .slice(1)
      .map((row) => row.textContent ?? '');
    expect(rowNames[0]).toContain('Active Student');

    await userEvent.click(screen.getByRole('button', { name: /Messages/ }));
    await waitFor(() => expect(messagesHeader()).toHaveAttribute('aria-sort', 'ascending'));
    expect(screen.getAllByRole('row')[1].textContent ?? '').toContain('Quiet Student');
  });
  describe('analytics section', () => {
    it('renders the analytics panels above the agents table', async () => {
      renderDashboard();

      expect(await screen.findByText('How the class is using your agents')).toBeInTheDocument();
      expect(await screen.findByText('Students who used an agent')).toBeInTheDocument();
      expect(await screen.findByText('Conversation depth')).toBeInTheDocument();
    });

    it('shows the empty state when the window holds no activity', async () => {
      mockGetAdminAgentAnalytics.mockResolvedValue(emptyAnalytics);

      renderDashboard();

      expect(await screen.findByText('No agent activity in this window yet.')).toBeInTheDocument();
    });

    it('hides the analytics section on the per-student drill-down', async () => {
      renderDashboard();

      const agentLink = await screen.findByRole('button', {
        name: 'View student progress for Case Study Coach',
      });
      await userEvent.click(agentLink);

      await waitFor(() =>
        expect(screen.queryByText('How the class is using your agents')).not.toBeInTheDocument(),
      );
    });

    it('scales the conversation bar to the busiest agent in view', async () => {
      mockGetAdminAgentUsage.mockResolvedValue({
        agents: [
          { ...agentUsage.agents[0], agent_id: 'agent_1', conversationCount: 12 },
          {
            ...agentUsage.agents[0],
            agent_id: 'agent_2',
            name: 'Quiet Agent',
            conversationCount: 3,
          },
        ],
      });

      const { container } = renderDashboard();
      await screen.findByText('Quiet Agent');

      const bars = container.querySelectorAll('[data-usage-bar]');
      expect(bars).toHaveLength(2);
      expect((bars[0] as HTMLElement).style.width).toBe('100%');
      expect((bars[1] as HTMLElement).style.width).toBe('25%');
    });
  });

  /**
   * `Root` wraps every route in a fixed-height `overflow-hidden` shell, so a page with
   * no scroll container of its own has everything below the fold clipped outright —
   * the dashboard was only readable by zooming the browser out.
   */
  it('owns a vertical scroll container', async () => {
    renderDashboard();

    const scroller = await screen.findByTestId('admin-scroll');
    expect(scroller.className).toContain('overflow-y-auto');
    expect(scroller.className).toContain('h-full');
  });

  describe('agent card strip', () => {
    it('renders a card alongside the usage table', async () => {
      renderDashboard();

      expect(await screen.findByRole('list', { name: 'Agents you manage' })).toBeInTheDocument();
      expect(screen.getByText('Walks students through Harvard-style cases.')).toBeInTheDocument();
      expect(screen.getByRole('table')).toBeInTheDocument();
    });

    it('drills into student progress when a card is clicked', async () => {
      renderDashboard();

      const list = await screen.findByRole('list', { name: 'Agents you manage' });
      const card = within(list).getByRole('button', { name: 'Case Study Coach' });
      await userEvent.click(card);

      expect(await screen.findByRole('heading', { name: /Case Study Coach/ })).toBeInTheDocument();
      expect(card).toHaveAttribute('aria-current', 'true');
    });

    it('shows the course in the usage table, and a dash when an agent has none', async () => {
      mockGetAdminAgentUsage.mockResolvedValue({
        agents: [
          agentUsage.agents[0],
          { ...agentUsage.agents[0], agent_id: 'agent_2', name: 'No Course Agent', course: null },
        ],
      });
      renderDashboard();

      const table = await screen.findByRole('table');
      expect(within(table).getByRole('columnheader', { name: 'Course' })).toBeInTheDocument();
      expect(within(table).getByText('BADM 350')).toBeInTheDocument();

      const row = within(table).getByText('No Course Agent').closest('tr') as HTMLElement;
      expect(within(row).getByText('None')).toBeInTheDocument();
    });

    it('returns to the agent list from browser back and from the sidebar link', async () => {
      renderDashboard();
      const openCard = async () => {
        const list = await screen.findByRole('list', { name: 'Agents you manage' });
        await userEvent.click(within(list).getByRole('button', { name: 'Case Study Coach' }));
        expect(
          await screen.findByRole('button', { name: 'Back to all agents' }),
        ).toBeInTheDocument();
      };
      const expectList = async () => {
        expect(
          await screen.findByRole('button', { name: 'View student progress for Case Study Coach' }),
        ).toBeInTheDocument();
        expect(
          screen.queryByRole('button', { name: 'Back to all agents' }),
        ).not.toBeInTheDocument();
      };

      await openCard();
      await userEvent.click(screen.getByTestId('browser-back'));
      await expectList();

      await openCard();
      await userEvent.click(screen.getByTestId('sidebar-admin'));
      await expectList();
    });

    it('keeps the strip visible during the drill-down', async () => {
      renderDashboard();

      const list = await screen.findByRole('list', { name: 'Agents you manage' });
      await userEvent.click(within(list).getByRole('button', { name: 'Case Study Coach' }));

      await waitFor(() => expect(mockGetAdminAgentStudentUsage).toHaveBeenCalled());
      expect(screen.getByRole('list', { name: 'Agents you manage' })).toBeInTheDocument();
    });
  });

  describe('editing an agent', () => {
    it('opens the builder on the agent whose pencil was clicked', async () => {
      renderDashboard();

      await userEvent.click(await screen.findByRole('button', { name: 'Edit Case Study Coach' }));

      const panel = await screen.findByTestId('agent-panel-switch');
      expect(panel).toHaveAttribute('data-initial-agent-id', 'agent_1');
      expect(panel).toHaveAttribute('data-hide-agent-select', 'true');
      expect(await screen.findByText('Edit agent · Case Study Coach')).toBeInTheDocument();
    });

    /**
     * The create path deliberately navigates to a new chat on success. An edit must not:
     * the professor is mid-review and would lose the class and window filters they set.
     */
    it('stays on the dashboard while editing', async () => {
      renderDashboard();

      await userEvent.click(await screen.findByRole('button', { name: 'Edit Case Study Coach' }));
      await screen.findByTestId('agent-panel-switch');
      await userEvent.keyboard('{Escape}');

      expect(await screen.findByRole('heading', { name: /agent dashboard/i })).toBeInTheDocument();
    });

    it('refetches usage when the edit dialog closes so a rename shows up', async () => {
      renderDashboard();

      await userEvent.click(await screen.findByRole('button', { name: 'Edit Case Study Coach' }));
      await screen.findByTestId('agent-panel-switch');
      const callsBefore = mockGetAdminAgentUsage.mock.calls.length;

      await userEvent.keyboard('{Escape}');

      await waitFor(() =>
        expect(mockGetAdminAgentUsage.mock.calls.length).toBeGreaterThan(callsBefore),
      );
    });

    /**
     * Editing is authorised by the EDIT scope the server already applied to this list.
     * A professor who may not create agents may still revise the ones they own.
     */
    it('offers the pencil to a professor without create permission', async () => {
      mockUseHasAccess.mockReturnValue(false);
      renderDashboard();

      expect(
        await screen.findByRole('button', { name: 'Edit Case Study Coach' }),
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /build an agent/i })).not.toBeInTheDocument();
    });

    it('offers the pencil even when the agent cannot be deleted', async () => {
      mockGetAdminAgentUsage.mockResolvedValue({
        agents: [{ ...agentUsage.agents[0], canDelete: false }],
      });
      renderDashboard();

      expect(
        await screen.findByRole('button', { name: 'Edit Case Study Coach' }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /Delete Case Study Coach/ }),
      ).not.toBeInTheDocument();
    });
  });

  describe('drafts and collaborators', () => {
    const emptyDrafts = { agent_id: 'agent_1', version: 7, collaborators: [], drafts: [] };

    it('shows the production version and lets the author expand the drafts panel', async () => {
      mockGetAdminAgentDrafts.mockResolvedValue(emptyDrafts);
      renderDashboard();
      expect(await screen.findByText('v7 in production')).toBeInTheDocument();
      await userEvent.click(
        within(screen.getByRole('table')).getByRole('button', {
          name: 'Drafts of Case Study Coach',
        }),
      );
      expect(
        await screen.findByText(
          'No open drafts. Collaborators start one from their own dashboard.',
        ),
      ).toBeInTheDocument();
      await waitFor(() => expect(mockGetAdminAgentDrafts).toHaveBeenCalledWith('agent_1'));
    });

    it('gives a collaborator a pencil that opens their own draft, never production', async () => {
      mockGetAdminAgentUsage.mockResolvedValue({
        agents: [{ ...agentUsage.agents[0], isAuthor: false, isCollaborator: true, draftCount: 0 }],
      });
      mockGetAdminAgentDrafts.mockResolvedValue(emptyDrafts);
      mockOpenAdminAgentDraft.mockResolvedValue({ draft_id: 'agent_1_me', created: true });
      renderDashboard();
      await screen.findByText('Case Study Coach');
      expect(
        screen.queryByRole('button', { name: 'Edit Case Study Coach' }),
      ).not.toBeInTheDocument();
      await userEvent.click(
        within(screen.getByRole('table')).getByRole('button', {
          name: 'Edit your draft of Case Study Coach',
        }),
      );
      await waitFor(() => expect(mockOpenAdminAgentDraft).toHaveBeenCalledWith('agent_1'));
      await waitFor(() =>
        expect(screen.getByTestId('agent-panel-switch')).toHaveAttribute(
          'data-initial-agent-id',
          'agent_1_me',
        ),
      );
    });

    it('still lets a collaborator start a draft from the drafts panel', async () => {
      mockGetAdminAgentUsage.mockResolvedValue({
        agents: [{ ...agentUsage.agents[0], isAuthor: false, isCollaborator: true, draftCount: 0 }],
      });
      mockGetAdminAgentDrafts.mockResolvedValue(emptyDrafts);
      mockOpenAdminAgentDraft.mockResolvedValue({ draft_id: 'agent_1_me', created: true });
      renderDashboard();
      await screen.findByText('Case Study Coach');
      await userEvent.click(
        within(screen.getByRole('table')).getByRole('button', {
          name: 'Drafts of Case Study Coach',
        }),
      );
      await userEvent.click(await screen.findByRole('button', { name: 'Start a draft' }));
      await waitFor(() =>
        expect(screen.getByTestId('agent-panel-switch')).toHaveAttribute(
          'data-initial-agent-id',
          'agent_1_me',
        ),
      );
    });
  });
});
