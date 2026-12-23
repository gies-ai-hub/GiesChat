import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { RecoilRoot } from 'recoil';
import type { AppKey, AppKeysResponse } from 'librechat-data-provider';
import AppKeysPage from '../AppKeysPage';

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
    {
      id: 'agent_exam',
      name: 'FIN 300 Exam Review',
      model: 'gpt-6.2-sol',
      documents: 5,
      tokensIn: 2_050_000,
      tokensOut: 240_000,
      conversations: 96,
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

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <RecoilRoot>
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <AppKeysPage />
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

it('shows usage tiles and one table row per key with its daily cap', async () => {
  renderPage();
  expect(await screen.findByRole('heading', { name: 'API keys', level: 1 })).toBeInTheDocument();
  expect(document.title).toBe('API keys | GiesChat');
  const table = await screen.findByRole('table', { name: 'Your app keys' });
  const row = within(table).getByRole('row', { name: /FIN 300 Study Hub/ });
  expect(within(row).getByText('Anyone')).toBeInTheDocument();
  expect(within(row).getByText('Live')).toBeInTheDocument();
  expect(within(row).getByText('412K of 1M today')).toBeInTheDocument();
  expect(within(row).getByText('3.47M')).toBeInTheDocument();
  const usage = screen.getByRole('region', { name: 'How your apps are being used' });
  expect(within(usage).getByText('Tokens in').closest('div')).toHaveTextContent('3.47M');
  expect(mockGetAppKeys).toHaveBeenCalledWith({ days: 30 });
});

it("opens a key's agents and goes back", async () => {
  renderPage();
  await userEvent.click(await screen.findByRole('button', { name: 'FIN 300 Study Hub' }));
  const heading = await screen.findByRole('heading', { name: 'FIN 300 Study Hub', level: 2 });
  await waitFor(() => expect(heading).toHaveFocus());
  const agents = screen.getByRole('table', { name: 'Agents made by this key' });
  const flash = within(agents).getByRole('row', { name: /FIN 300 Flashcards/ });
  expect(within(flash).getByText('gpt-6-luna')).toBeInTheDocument();
  expect(within(flash).getByText('1.42M')).toBeInTheDocument();
  expect(within(flash).getByText('41%')).toBeInTheDocument();
  expect(
    within(flash).getByRole('link', { name: 'Open FIN 300 Flashcards in chat' }),
  ).toHaveAttribute('href', '/c/new?agent_id=agent_flash');

  await userEvent.click(screen.getByRole('button', { name: 'Back to keys' }));
  expect(await screen.findByRole('table', { name: 'Your app keys' })).toBeInTheDocument();
});

it('new key: Entra app ID appears only for Illinois sign-in and is required there', async () => {
  renderPage();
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
  renderPage();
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
  await userEvent.click(within(secret).getByRole('button', { name: 'Copy key' }));
  expect(mockCopy).toHaveBeenCalledWith('sk-secret-anyone');
  await userEvent.click(within(secret).getByRole('button', { name: 'Done' }));
  await waitFor(() => expect(screen.queryByText('sk-secret-anyone')).not.toBeInTheDocument());
});

it('shows the All users view and cap controls only to admins', async () => {
  renderPage();
  await screen.findByRole('table', { name: 'Your app keys' });
  expect(screen.queryByRole('tab', { name: 'All users' })).not.toBeInTheDocument();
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
  renderPage();
  await userEvent.click(await screen.findByRole('tab', { name: 'All users' }));
  const table = await screen.findByRole('table', { name: "Everyone's app keys" });
  const row = await within(table).findByRole('row', { name: /Case Interview Buddy/ });
  expect(within(row).getByText('Jordan Lee')).toBeInTheDocument();
  expect(within(row).queryByRole('button', { name: /^Edit key/ })).not.toBeInTheDocument();

  await userEvent.click(
    within(row).getByRole('button', { name: 'Change daily cap for Case Interview Buddy' }),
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
  renderPage();
  await userEvent.click(
    await screen.findByRole('button', { name: 'Revoke key FIN 300 Study Hub' }),
  );
  const dialog = await screen.findByRole('dialog', { name: 'Revoke FIN 300 Study Hub?' });
  expect(mockRevoke).not.toHaveBeenCalled();
  expect(within(dialog).getByText(/Its 2 agents stay/)).toBeInTheDocument();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Revoke key' }));
  await waitFor(() => expect(mockRevoke).toHaveBeenCalledWith('k1'));
});

it('marks a key at its cap as paused', async () => {
  mockGetAppKeys.mockResolvedValue(response([appKey({ tokensToday: 1_000_000 })]));
  renderPage();
  const row = await screen.findByRole('row', { name: /FIN 300 Study Hub/ });
  expect(within(row).getByText('Paused: daily cap')).toBeInTheDocument();
  expect(within(row).getByText('Paused until midnight · 1M cap')).toBeInTheDocument();
  expect(screen.getByText('Paused today').closest('div')).toHaveTextContent('1');
});

it('says when usage cannot be counted', async () => {
  mockGetAppKeys.mockResolvedValue(response([appKey()], { usageAvailable: false }));
  renderPage();
  expect(await screen.findByText(/Usage isn't available/)).toBeInTheDocument();
  expect(screen.queryByText('Tokens in')).not.toBeInTheDocument();
});

it('suggests a first key when there are none', async () => {
  mockGetAppKeys.mockResolvedValue(response([]));
  renderPage();
  expect(
    await screen.findByText('No app keys yet. Choose New key to make one for your app.'),
  ).toBeInTheDocument();
});
