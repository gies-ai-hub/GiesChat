import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RecoilRoot } from 'recoil';
import { MemoryRouter } from 'react-router-dom';
import type { AdminAgentUsage } from 'librechat-data-provider';
import ApiAccessDialog from '../ApiAccessDialog';

const mockCopy = jest.fn((_text: string) => true);
jest.mock('copy-to-clipboard', () => (text: string) => mockCopy(text));
const mockGetAdminApiKeys = jest.fn();
const mockCreate = jest.fn();
const mockRevoke = jest.fn();

jest.mock('librechat-data-provider', () => {
  const actual = jest.requireActual('librechat-data-provider');
  return {
    ...actual,
    dataService: {
      ...actual.dataService,
      getAdminApiKeys: () => mockGetAdminApiKeys(),
      createAdminAgentApiKey: (agentId: string, params: unknown) => mockCreate(agentId, params),
      revokeAdminApiKey: (keyId: string) => mockRevoke(keyId),
    },
  };
});

const APP_ID = '11111111-2222-3333-4444-555555555555';
const agent = { agent_id: 'agent_1', name: 'Case Coach' } as AdminAgentUsage;
const key = (id: string, agentId: string, name: string, kind: 'manage' | 'site' = 'manage') => ({
  id,
  agentId,
  name,
  kind,
  keyPrefix: 'sk-abcde',
  audience: kind === 'site' ? APP_ID : '',
  lastUsedAt: null,
  requestCount: 4,
  createdAt: '2026-10-24T12:00:00.000Z',
});

function renderDialog() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <RecoilRoot>
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <ApiAccessDialog agent={agent} onOpenChange={jest.fn()} />
        </QueryClientProvider>
      </MemoryRouter>
    </RecoilRoot>,
  );
}

/** The coding-agent skill is a static docs file; the dialog swaps in the agent's id. */
const SKILL = 'Agent id: `agent_YOUR_AGENT_ID`\nmodel="agent_YOUR_AGENT_ID"\n';
const mockFetch = jest.fn();
beforeAll(() => {
  global.fetch = mockFetch as unknown as typeof fetch;
});

beforeEach(() => {
  jest.clearAllMocks();
  mockFetch.mockResolvedValue({ ok: true, text: () => Promise.resolve(SKILL) });
  mockGetAdminApiKeys.mockResolvedValue({
    keys: [
      key('k1', 'agent_1', 'Syllabus sync'),
      key('k0', 'agent_1', 'BADM 350 site', 'site'),
      key('k2', 'agent_2', 'Other agent script'),
    ],
  });
});

it("lists only this agent's keys, telling management keys from old site keys", async () => {
  renderDialog();
  expect(await screen.findByText('Syllabus sync')).toBeInTheDocument();
  expect(screen.queryByText('Other agent script')).not.toBeInTheDocument();
  expect(screen.getByText('Manage')).toBeInTheDocument();
  expect(screen.getByText('Site · old')).toBeInTheDocument();
  expect(screen.getByText(/Lets a site chat as signed-in students/)).toBeInTheDocument();
  expect(screen.getByRole('list', { name: 'Keys' })).toBeInTheDocument();
});

it("says what the key can and can't do, and links apps to the API keys page", async () => {
  renderDialog();
  await screen.findByText('Syllabus sync');
  const cannot = screen.getByRole('heading', { name: "This key can't" });
  expect(cannot.nextElementSibling).toHaveTextContent('Chat with the agent');
  expect(screen.getByRole('link', { name: 'the API keys page' })).toHaveAttribute(
    'href',
    '/api-keys',
  );
});

it('asks for a name only, and explains an empty one until it is fixed', async () => {
  renderDialog();
  await userEvent.click(await screen.findByRole('button', { name: 'New key' }));
  const field = screen.getByLabelText('Key name (required)');
  expect(field).toHaveFocus();
  expect(screen.queryByLabelText(/Entra/)).not.toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: 'Create key' }));
  expect(field).toHaveFocus();
  expect(field).toHaveAttribute('aria-invalid', 'true');
  expect(field).toHaveAccessibleDescription(/Enter a name for the key/);
  expect(mockCreate).not.toHaveBeenCalled();

  await userEvent.type(field, 'Sync');
  expect(field).toHaveAttribute('aria-invalid', 'false');
  expect(screen.queryByText(/Enter a name for the key/)).not.toBeInTheDocument();
});

it('returns focus to New key on Cancel', async () => {
  renderDialog();
  await userEvent.click(await screen.findByRole('button', { name: 'New key' }));
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.getByRole('button', { name: 'New key' })).toHaveFocus();
});

it('shows a new management key once, with a management quickstart, and keeps focus in place', async () => {
  mockCreate.mockResolvedValue({
    key: 'sk-secret-123',
    apiKey: key('k3', 'agent_1', 'New script'),
  });
  renderDialog();
  await userEvent.click(await screen.findByRole('button', { name: 'New key' }));
  await userEvent.type(screen.getByLabelText('Key name (required)'), 'New script');
  await userEvent.click(screen.getByRole('button', { name: 'Create key' }));
  const title = await screen.findByRole('heading', { name: 'Key created: New script' });
  await waitFor(() => expect(title).toHaveFocus());
  expect(title).toHaveAccessibleDescription(/won't see it again/);
  expect(screen.getAllByText(/sk-secret-123/).length).toBeGreaterThan(0);
  expect(screen.getByText(/\/analytics/)).toBeInTheDocument();
  expect(screen.queryByText(/X-GiesChat-User-Token/)).not.toBeInTheDocument();
  expect(mockCreate).toHaveBeenCalledWith('agent_1', { name: 'New script' });

  await userEvent.click(screen.getByRole('button', { name: 'Done' }));
  expect(screen.queryByText(/sk-secret-123/)).not.toBeInTheDocument();
  expect(document.activeElement?.tagName).toBe('BUTTON');
  expect(document.activeElement).toHaveAccessibleName(/New key|Revoke key New script/);
});

it('asks before revoking, and Keep leaves the key alone', async () => {
  mockRevoke.mockResolvedValue({ deleted: true });
  renderDialog();
  await userEvent.click(await screen.findByRole('button', { name: 'Revoke key Syllabus sync' }));
  expect(
    screen.getByText(/Revoke Syllabus sync\? Anything using it stops working/),
  ).toBeInTheDocument();
  const keep = screen.getByRole('button', { name: 'Keep' });
  expect(keep).toHaveFocus();
  await userEvent.click(keep);
  expect(screen.getByRole('button', { name: 'Revoke key Syllabus sync' })).toHaveFocus();
  expect(mockRevoke).not.toHaveBeenCalled();

  await userEvent.click(screen.getByRole('button', { name: 'Revoke key Syllabus sync' }));
  await userEvent.click(screen.getByRole('button', { name: 'Revoke key' }));
  await waitFor(() => expect(mockRevoke).toHaveBeenCalledWith('k1'));
});

it("copies the coding-agent skill with this agent's id filled in", async () => {
  const user = userEvent.setup();
  renderDialog();
  await screen.findByText('Syllabus sync');
  expect(mockFetch).toHaveBeenCalledWith('/docs/skills/gieschat-agent-api/SKILL.md');
  await user.click(screen.getByRole('button', { name: 'Copy for coding agent' }));
  expect(mockCopy).toHaveBeenCalledWith('Agent id: `agent_1`\nmodel="agent_1"\n');
});

it('asks for the skill again when it failed to load', async () => {
  mockFetch.mockResolvedValueOnce({ ok: false, status: 503 });
  const user = userEvent.setup();
  renderDialog();
  await screen.findByText('Syllabus sync');
  await user.click(screen.getByRole('button', { name: 'Copy for coding agent' }));
  expect(mockCopy).not.toHaveBeenCalled();
  await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
});
