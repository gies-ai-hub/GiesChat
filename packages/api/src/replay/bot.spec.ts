import { Types } from 'mongoose';
import { botCookies, cleanupBotData, ensureReplayBot, replayAvailability } from './bot';
import type { ReplayDeps } from './bot';

jest.mock('@librechat/data-schemas', () => ({
  ...jest.requireActual('@librechat/data-schemas'),
  logger: { error: jest.fn(), warn: jest.fn(), debug: jest.fn(), info: jest.fn() },
}));

const botId = new Types.ObjectId();

const makeDeps = (existing: { _id: Types.ObjectId } | null = null): ReplayDeps => ({
  findUser: jest.fn().mockResolvedValue(existing),
  createUser: jest.fn().mockResolvedValue(botId),
  createSession: jest.fn().mockResolvedValue({ session: {}, refreshToken: 'rt-123' }),
  deleteConvos: jest.fn().mockResolvedValue({}),
  deleteUserAgents: jest.fn().mockResolvedValue(undefined),
  deleteAllUserSessions: jest.fn().mockResolvedValue({}),
});

describe('Replay Bot', () => {
  it('creates the bot once as a plain user with no password, then reuses it', async () => {
    const first = makeDeps();
    expect(await ensureReplayBot(first)).toBe(botId.toString());
    const [data] = (first.createUser as jest.Mock).mock.calls[0];
    expect(data).toMatchObject({
      email: 'replay-bot@gieschat.invalid',
      name: 'Replay Bot',
      role: 'USER',
      termsAccepted: true,
      emailVerified: true,
    });
    expect(data.password).toBeUndefined();

    const again = makeDeps({ _id: botId });
    expect(await ensureReplayBot(again)).toBe(botId.toString());
    expect(again.createUser).not.toHaveBeenCalled();
  });

  it('cookies carry the minted refresh token for the app host only', async () => {
    const deps = makeDeps();
    const cookies = await botCookies(deps, botId.toString(), 'https://gieschat.example.edu');
    expect(deps.createSession).toHaveBeenCalledWith(botId.toString(), { expiresIn: 900_000 });
    expect(cookies).toEqual([
      expect.objectContaining({
        name: 'refreshToken',
        value: 'rt-123',
        domain: 'gieschat.example.edu',
        secure: true,
        httpOnly: true,
        sameSite: 'Strict',
        path: '/',
      }),
      expect.objectContaining({
        name: 'token_provider',
        value: 'librechat',
        domain: 'gieschat.example.edu',
        secure: true,
      }),
    ]);
    const local = await botCookies(deps, botId.toString(), 'http://localhost:3080');
    expect(local[0]).toMatchObject({ domain: 'localhost', secure: false });
  });

  it('cleanup keeps going when one delete throws', async () => {
    const deps = makeDeps();
    (deps.deleteConvos as jest.Mock).mockRejectedValue(
      new Error('Conversation not found or already deleted.'),
    );
    await expect(cleanupBotData(deps, botId.toString())).resolves.toBeUndefined();
    expect(deps.deleteUserAgents).toHaveBeenCalledWith(botId.toString());
    expect(deps.deleteAllUserSessions).toHaveBeenCalledWith(botId.toString());
  });

  it('availability needs a key and guest login off', () => {
    expect(replayAvailability({})).toEqual({ available: false, reason: 'no_api_key' });
    expect(replayAvailability({ ANTHROPIC_API_KEY: 'user_provided' })).toEqual({
      available: false,
      reason: 'no_api_key',
    });
    expect(replayAvailability({ ANTHROPIC_API_KEY: 'k', GIESCHAT_GUEST_LOGIN: 'true' })).toEqual({
      available: false,
      reason: 'guest_login',
    });
    expect(replayAvailability({ ANTHROPIC_API_KEY: 'k' })).toEqual({ available: true });
  });
});
