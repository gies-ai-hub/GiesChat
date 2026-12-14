import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { RecoilRoot } from 'recoil';
import type { AppKey, AppKeysResponse } from 'librechat-data-provider';
import AppKeysPanel from '../AppKeysPanel';

const mockCopy = jest.fn((_text: string) => true);
jest.mock('copy-to-clipboard', () => (text: string) => mockCopy(text));
const mockGetAppKeys = jest.fn();
const mockCreate = jest.fn();
const mockUpdate = jest.fn();
const mockRegenerate = jest.fn();
const mockRevoke = jest.fn();
const mockSetCap = jest.fn();

jest.mock('librechat-data-provider', () => {
  const actual = jest.requireActual('librechat-data-provider');
  return {
    ...actual,
    dataService: {
      ...actual.dataService,
      getAppKeys: (params: unknown) => mockGetAppKeys(params),
      createAppKey: (params: unknown) => mockCreate(params),
      updateAppKey: (keyId: string, params: unknown) => mockUpdate(keyId, params),
      regenerateAppKey: (keyId: string) => mockRegenerate(keyId),
      revokeAppKey: (keyId: string) => mockRevoke(keyId),
      setAppKeyCap: (keyId: string, cap: number | null) => mockSetCap(keyId, cap),
    },
  };
});

const APP_ID = '11111111-2222-3333-4444-555555555555';

const appKey = (overrides: Partial<AppKey> = {}): AppKey => ({
  id: 'k1',
  name: 'FIN 300 Study Hub',
  keyPrefix: 'sk-3f9a2',
  audience: null,
  lastUsedAt: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  mine: true,
  dailyTokenCap: 1_000_000,
  capIsDefault: true,
  tokensToday: 412_000,
  tokensIn: 3_470_000,
  tokensOut: 428_000,
  conversations: 310,
  users: 78,
  agents: [
    {
      id: 'agent_flash',
      name: 'FIN 300 Flashcards',
      model: 'gpt-6-luna',
      documents: 3,
      tokensIn: 1_420_000,
      tokensOut: 188_000,
      conversations: 214,
    },
  ],
  ...overrides,
});

const response = (keys: AppKey[], extra: Partial<AppKeysResponse> = {}): AppKeysResponse => ({
  keys,
  usageAvailable: true,
  defaultDailyTokenCap: 1_000_000,
  isAdmin: false,
  ...extra,
});

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <RecoilRoot>
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <AppKeysPanel />
        </MemoryRouter>
      </QueryClientProvider>
    </RecoilRoot>,
  );
}

const mockFetch = jest.fn();
beforeAll(() => {
  global.fetch = mockFetch as unknown as typeof fetch;
});

beforeEach(() => {
  jest.clearAllMocks();
  mockFetch.mockResolvedValue({ ok: true, text: () => Promise.resolve('# skill') });
  mockGetAppKeys.mockResolvedValue(response([appKey()]));
});

it("lists keys with their agents and today's use", async () => {
  renderPanel();
  const card = await screen.findByRole('article', { name: 'FIN 300 Study Hub' });
  expect(within(card).getByText('Anyone')).toBeInTheDocument();
  expect(within(card).getByText(/Today: 412K of 1M tokens/)).toBeInTheDocument();
  await userEvent.click(
    within(card).getByRole('button', { name: /Agents made by this key \(1\)/ }),
  );
  const link = within(card).getByRole('link', { name: 'FIN 300 Flashcards' });
  expect(link).toHaveAttribute('href', '/c/new?agent_id=agent_flash');
  expect(
    within(card).getByText(/1.42M in · 188K out · 214 conversations · 3 documents/),
  ).toBeInTheDocument();
  expect(mockGetAppKeys).toHaveBeenCalledWith({ days: 30 });
});

it('uses singular words for one', async () => {
  mockGetAppKeys.mockResolvedValue(
    response([
      appKey({
        conversations: 1,
        users: 1,
        agents: [
          {
            id: 'agent_one',
            name: 'Solo',
            model: 'gpt-6-luna',
            documents: 1,
            tokensIn: 900,
            tokensOut: 40,
            conversations: 1,
          },
        ],
      }),
    ]),
  );
  renderPanel();
  const card = await screen.findByRole('article', { name: 'FIN 300 Study Hub' });
  expect(within(card).getByText(/1 conversation · 1 user$/)).toBeInTheDocument();
  await userEvent.click(within(card).getByRole('button', { name: /Agents made by this key/ }));
  expect(
    within(card).getByText('900 in · 40 out · 1 conversation · 1 document'),
  ).toBeInTheDocument();
});

it('new key: Entra app ID appears only for Illinois sign-in and is required there', async () => {
  renderPanel();
  await userEvent.click(await screen.findByRole('button', { name: 'New key' }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).queryByLabelText("Site's Entra app ID")).not.toBeInTheDocument();
  expect(within(dialog).getByRole('radio', { name: /Anyone, no sign-in/ })).toBeChecked();

  await userEvent.type(within(dialog).getByLabelText('Key name'), 'Case Coach');
  await userEvent.click(within(dialog).getByRole('radio', { name: /Illinois sign-in only/ }));
  const appId = within(dialog).getByLabelText("Site's Entra app ID");
  await userEvent.click(within(dialog).getByRole('button', { name: 'Create key' }));
  expect(appId).toHaveAttribute('aria-invalid', 'true');
  expect(appId).toHaveFocus();
  expect(mockCreate).not.toHaveBeenCalled();

  mockCreate.mockResolvedValue({
    key: 'sk-secret-1',
    appKey: appKey({ id: 'k2', audience: APP_ID }),
  });
  await userEvent.type(appId, APP_ID);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Create key' }));
  await waitFor(() =>
    expect(mockCreate).toHaveBeenCalledWith({ name: 'Case Coach', audience: APP_ID }),
  );
});

it('anyone key create sends audience null and shows the key once', async () => {
  mockCreate.mockResolvedValue({
    key: 'sk-secret-anyone',
    appKey: appKey({ id: 'k2', name: 'Case Coach' }),
  });
  renderPanel();
  await userEvent.click(await screen.findByRole('button', { name: 'New key' }));
  const dialog = await screen.findByRole('dialog');
  await userEvent.type(within(dialog).getByLabelText('Key name'), 'Case Coach');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Create key' }));
  await waitFor(() =>
    expect(mockCreate).toHaveBeenCalledWith({ name: 'Case Coach', audience: null }),
  );

  const secret = await screen.findByRole('dialog', { name: 'Case Coach' });
  expect(
    within(secret).getByText("Copy this key now. You won't see it again."),
  ).toBeInTheDocument();
  expect(within(secret).getByText('sk-secret-anyone')).toBeInTheDocument();
  expect(within(secret).getByText(/"user":/)).toBeInTheDocument();
  await userEvent.click(within(secret).getByRole('button', { name: 'Copy key' }));
  expect(mockCopy).toHaveBeenCalledWith('sk-secret-anyone');
  await userEvent.click(within(secret).getByRole('button', { name: 'Done' }));
  await waitFor(() => expect(screen.queryByText('sk-secret-anyone')).not.toBeInTheDocument());
});

it('All users switch shows only for admins', async () => {
  renderPanel();
  await screen.findByRole('article', { name: 'FIN 300 Study Hub' });
  expect(screen.queryByRole('switch', { name: 'All users' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Change daily cap/ })).not.toBeInTheDocument();
});

it('admins see everyone and can change a cap', async () => {
  const theirs = appKey({
    id: 'k9',
    name: 'Case Interview Buddy',
    mine: false,
    owner: { id: 'u9', name: 'Jordan Lee' },
  });
  mockGetAppKeys.mockImplementation(async (params: { view?: string }) =>
    params.view === 'admin'
      ? response([appKey(), theirs], { isAdmin: true })
      : response([appKey()], { isAdmin: true }),
  );
  mockSetCap.mockResolvedValue({ updated: true });
  renderPanel();
  await userEvent.click(await screen.findByRole('switch', { name: 'All users' }));
  const card = await screen.findByRole('article', { name: 'Case Interview Buddy' });
  expect(within(card).getByText('Jordan Lee')).toBeInTheDocument();
  expect(within(card).queryByRole('button', { name: /Edit key/ })).not.toBeInTheDocument();

  await userEvent.click(
    within(card).getByRole('button', { name: 'Change daily cap for Case Interview Buddy' }),
  );
  const dialog = await screen.findByRole('dialog');
  const input = within(dialog).getByLabelText('Tokens per day (in + out)');
  await userEvent.clear(input);
  await userEvent.type(input, '5000');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save cap' }));
  expect(input).toHaveAttribute('aria-invalid', 'true');
  await userEvent.clear(input);
  await userEvent.type(input, '250000');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save cap' }));
  await waitFor(() => expect(mockSetCap).toHaveBeenCalledWith('k9', 250000));
});

it('revoke asks first', async () => {
  mockRevoke.mockResolvedValue({ deleted: true });
  renderPanel();
  const card = await screen.findByRole('article', { name: 'FIN 300 Study Hub' });
  await userEvent.click(within(card).getByRole('button', { name: 'Revoke key FIN 300 Study Hub' }));
  const dialog = await screen.findByRole('dialog', { name: 'Revoke FIN 300 Study Hub?' });
  expect(mockRevoke).not.toHaveBeenCalled();
  expect(within(dialog).getByText(/Its 1 agent stays/)).toBeInTheDocument();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Revoke key' }));
  await waitFor(() => expect(mockRevoke).toHaveBeenCalledWith('k1'));
});

it('cap at limit shows the paused message', async () => {
  mockGetAppKeys.mockResolvedValue(response([appKey({ tokensToday: 1_000_000 })]));
  renderPanel();
  expect(
    await screen.findByText(
      'Daily cap reached (1M tokens). The app is paused until midnight Central time.',
    ),
  ).toBeInTheDocument();
});

it('says when usage cannot be counted', async () => {
  mockGetAppKeys.mockResolvedValue(response([appKey()], { usageAvailable: false }));
  renderPanel();
  expect(await screen.findByText(/Usage isn't available/)).toBeInTheDocument();
});
