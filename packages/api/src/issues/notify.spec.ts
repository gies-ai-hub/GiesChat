import crypto from 'crypto';
import type { Request, Response } from 'express';
import {
  canEmailReporter,
  createGithubWebhookHandler,
  fixedIssueNumber,
  verifyGithubSignature,
} from './notify';

jest.mock('@librechat/data-schemas', () => ({
  ...jest.requireActual('@librechat/data-schemas'),
  logger: { error: jest.fn(), warn: jest.fn(), debug: jest.fn(), info: jest.fn() },
}));

const SECRET = 'hook-secret';
const REPO = 'gies-ai-hub/GiesChat';
const sign = (body: Buffer, secret = SECRET) =>
  `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;

const closed = (overrides: Record<string, unknown> = {}) => ({
  action: 'closed',
  issue: { number: 42, state_reason: 'completed' },
  repository: { full_name: REPO },
  ...overrides,
});

function call(
  handler: ReturnType<typeof createGithubWebhookHandler>,
  payload: unknown,
  { event = 'issues', signature }: { event?: string; signature?: string } = {},
) {
  const body = Buffer.from(JSON.stringify(payload));
  const headers: Record<string, string> = {
    'x-github-event': event,
    'x-hub-signature-256': signature ?? sign(body),
  };
  const req = { body, get: (name: string) => headers[name.toLowerCase()] } as unknown as Request;
  const res = {
    statusCode: 200,
    payload: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(value: unknown) {
      this.payload = value;
      return this;
    },
    end() {
      return this;
    },
  };
  return handler(req, res as unknown as Response).then(() => res);
}

const report = {
  reportId: 'ISS-ABCDEFGHIJ',
  userId: 'u1',
  description: 'Save failed',
  notify: true,
};

describe('canEmailReporter', () => {
  it('accepts a signed-in account with a real address', () => {
    expect(canEmailReporter({ email: 'jlee42@illinois.edu', provider: 'openid' })).toBe(true);
  });

  it('refuses guests, the Replay Bot and accounts with no address', () => {
    expect(canEmailReporter({ email: 'g@gieschat.local', provider: 'guest' })).toBe(false);
    expect(canEmailReporter({ email: 'x@y.edu', provider: 'openid', embedAgentId: 'a1' })).toBe(
      false,
    );
    expect(canEmailReporter({ email: 'replay-bot@gieschat.invalid', provider: 'local' })).toBe(
      false,
    );
    expect(canEmailReporter({ provider: 'openid' })).toBe(false);
  });
});

describe('verifyGithubSignature', () => {
  const body = Buffer.from('{"a":1}');

  it('accepts GitHub’s HMAC of the exact body', () => {
    expect(verifyGithubSignature(body, sign(body), SECRET)).toBe(true);
  });

  it('refuses a missing, malformed or wrong signature', () => {
    expect(verifyGithubSignature(body, undefined, SECRET)).toBe(false);
    expect(verifyGithubSignature(body, 'sha256=abc', SECRET)).toBe(false);
    expect(verifyGithubSignature(body, sign(body, 'other'), SECRET)).toBe(false);
  });
});

describe('fixedIssueNumber', () => {
  it('reads an issue closed as completed on our repo', () => {
    expect(fixedIssueNumber('issues', closed(), REPO)).toBe(42);
    expect(
      fixedIssueNumber(
        'issues',
        closed({ repository: { full_name: 'GIES-AI-HUB/giesChat' } }),
        REPO,
      ),
    ).toBe(42);
  });

  it('ignores other events, other actions, not-planned closes and other repos', () => {
    expect(fixedIssueNumber('issue_comment', closed(), REPO)).toBeNull();
    expect(fixedIssueNumber('issues', closed({ action: 'reopened' }), REPO)).toBeNull();
    expect(
      fixedIssueNumber(
        'issues',
        closed({ issue: { number: 42, state_reason: 'not_planned' } }),
        REPO,
      ),
    ).toBeNull();
    expect(
      fixedIssueNumber('issues', closed({ repository: { full_name: 'someone/else' } }), REPO),
    ).toBeNull();
  });
});

describe('createGithubWebhookHandler', () => {
  const make = (overrides: Partial<Parameters<typeof createGithubWebhookHandler>[0]> = {}) => {
    const deps = {
      secret: SECRET,
      repo: REPO,
      markFixed: jest.fn().mockResolvedValue(report),
      notifyFixed: jest.fn().mockResolvedValue(undefined),
      ...overrides,
    };
    return { deps, handler: createGithubWebhookHandler(deps) };
  };

  it('is off without a secret', async () => {
    const { deps, handler } = make({ secret: '' });
    const res = await call(handler, closed());
    expect(res.statusCode).toBe(404);
    expect(deps.markFixed).not.toHaveBeenCalled();
  });

  it('refuses a bad signature', async () => {
    const { deps, handler } = make();
    const res = await call(handler, closed(), { signature: 'sha256=00' });
    expect(res.statusCode).toBe(401);
    expect(deps.markFixed).not.toHaveBeenCalled();
  });

  it('answers GitHub’s ping', async () => {
    const { handler } = make();
    const res = await call(handler, { zen: 'hi' }, { event: 'ping' });
    expect(res.statusCode).toBe(200);
  });

  it('marks the report fixed and emails a reporter who opted in', async () => {
    const { deps, handler } = make();
    const res = await call(handler, closed());
    expect(res.statusCode).toBe(200);
    expect(deps.markFixed).toHaveBeenCalledWith(42);
    expect(deps.notifyFixed).toHaveBeenCalledWith(report);
  });

  it('sends nothing when the reporter did not opt in, or it was already fixed', async () => {
    const quiet = make({ markFixed: jest.fn().mockResolvedValue({ ...report, notify: false }) });
    await call(quiet.handler, closed());
    expect(quiet.deps.notifyFixed).not.toHaveBeenCalled();

    const again = make({ markFixed: jest.fn().mockResolvedValue(null) });
    await call(again.handler, closed());
    expect(again.deps.notifyFixed).not.toHaveBeenCalled();
  });

  it('ignores a close that is not a fix', async () => {
    const { deps, handler } = make();
    const res = await call(handler, closed({ issue: { number: 42, state_reason: 'not_planned' } }));
    expect(res.statusCode).toBe(200);
    expect(deps.markFixed).not.toHaveBeenCalled();
  });
});
