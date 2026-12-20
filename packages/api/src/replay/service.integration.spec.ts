import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createModels } from '@librechat/data-schemas';
import type { TReportStep } from 'librechat-data-provider';
import type { ReplayDeps } from './bot';
import { createReplayService, ReplayError } from './service';

jest.mock('@librechat/data-schemas', () => ({
  ...jest.requireActual('@librechat/data-schemas'),
  logger: { error: jest.fn(), warn: jest.fn(), debug: jest.fn(), info: jest.fn() },
}));

let mongoServer: MongoMemoryServer;
const reporter = new Types.ObjectId();
const admin = new Types.ObjectId().toString();
const botId = new Types.ObjectId();
const env = { ANTHROPIC_API_KEY: 'test-key', REPLAY_APP_URL: 'http://localhost:3080' };
const NOT_EXECUTED = 'Not executed: an earlier action in this turn failed.';

const steps: TReportStep[] = [
  { at: '2026-12-20T14:02:00.000Z', kind: 'page', path: '/agents' },
  { at: '2026-12-20T14:02:05.000Z', kind: 'click', role: 'button', name: 'Save' },
  {
    at: '2026-12-20T14:02:06.000Z',
    kind: 'api',
    method: 'PATCH',
    path: '/api/agents/agent_7f3',
    status: 500,
    ms: 2100,
  },
];

const usage = (output = 200) => ({
  input_tokens: 1000,
  output_tokens: output,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
});

const message = (content: unknown[], output?: number) => ({
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  content,
  stop_reason: content.some((b) => (b as { type: string }).type === 'tool_use')
    ? 'tool_use'
    : 'end_turn',
  usage: usage(output),
});

const browserCall = (id: string, name = 'screenshot') => ({
  type: 'tool_use',
  id,
  name,
  input: {},
  toolset_name: 'browser',
});
const customCall = (id: string, name: string, input: Record<string, unknown>) => ({
  type: 'tool_use',
  id,
  name,
  input,
});

const makeBrowser = () => ({
  toolsetName: 'browser' as const,
  toJSON: () => ({ type: 'browser_toolset_20260801', name: 'browser' }),
  toolResult: jest.fn(async (call: { id: string }) => ({
    type: 'tool_result',
    tool_use_id: call.id,
    toolset_name: 'browser',
    content: 'ok',
  })),
  close: jest.fn(async () => undefined),
});

const makeDeps = (): ReplayDeps => ({
  findUser: jest.fn().mockResolvedValue({ _id: botId }),
  createUser: jest.fn(),
  createSession: jest.fn().mockResolvedValue({ refreshToken: 'rt' }),
  deleteConvos: jest.fn().mockResolvedValue({}),
  deleteUserAgents: jest.fn().mockResolvedValue(undefined),
  deleteAllUserSessions: jest.fn().mockResolvedValue({}),
  deleteAllUserMemories: jest.fn().mockResolvedValue(0),
  deleteUserPrompts: jest.fn().mockResolvedValue(undefined),
  deletePresets: jest.fn().mockResolvedValue({}),
  deleteSharedLinks: jest.fn().mockResolvedValue({}),
});

const setup = (create: jest.Mock) => {
  const browser = makeBrowser();
  const deps = makeDeps();
  const openBrowser = jest.fn(async (opts: { onAction: (t: string) => void }) => {
    opts.onAction('Opened /agents');
    return browser;
  });
  const service = createReplayService({
    ...deps,
    env,
    client: { beta: { messages: { create } } } as never,
    openBrowser: openBrowser as never,
  });
  return { service, browser, deps, create, openBrowser };
};

const finished = async (runId: string) => {
  const { ReplayRun } = createModels(mongoose);
  for (let i = 0; i < 100; i++) {
    const run = await ReplayRun.findById(runId).lean();
    if (run && run.status !== 'running' && run.finishedAt) {
      // let the finally block (browser close, cleanup) settle
      await new Promise((resolve) => setTimeout(resolve, 20));
      return run;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('run never finished');
};

const blockingCreate = () =>
  jest.fn(
    (_params: unknown, options: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(new Error('Request was aborted.')));
      }),
  );

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  const { IssueReport } = createModels(mongoose);
  const base = {
    userId: reporter,
    description: 'Saving my agent fails with a red error.',
    route: '/agents',
    occurredAt: new Date(),
    evidence: [],
    diagnosis: 'Agent update failed validation.',
    confidence: 'high',
  };
  await IssueReport.create({ ...base, reportId: 'ISS-STEPS_0001', steps });
  await IssueReport.create({ ...base, reportId: 'ISS-EMPTY_0002' });
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await createModels(mongoose).ReplayRun.deleteMany({});
});

describe('replay service', () => {
  it('a verdict ends the run as reproduced and saves the evidence', async () => {
    const create = jest
      .fn()
      .mockResolvedValueOnce(
        message([
          browserCall('t1'),
          customCall('t2', 'mark_step', {
            index: 3,
            result: 'failed_again',
            note: 'PATCH returned 500 again',
          }),
        ]),
      )
      .mockResolvedValueOnce(
        message([
          customCall('t3', 'report_verdict', {
            reproduced: true,
            summary: 'Saving the agent fails again.',
            evidence: 'PATCH /api/agents/… → 500',
          }),
        ]),
      );
    const { service, browser, deps } = setup(create);
    const { runId } = await service.start('ISS-STEPS_0001', admin);
    const run = await finished(runId);

    expect(run.status).toBe('reproduced');
    expect(run.verdict?.evidence).toBe('PATCH /api/agents/… → 500');
    expect(run.steps).toEqual([
      { index: 3, result: 'failed_again', note: 'PATCH returned 500 again' },
    ]);
    expect(run.usage.costUsd).toBeGreaterThan(0);
    expect(run.actions.map((a) => a.text)).toContain('Opened /agents');
    expect(browser.close).toHaveBeenCalled();
    expect(deps.deleteAllUserSessions).toHaveBeenCalledWith(botId.toString());

    const view = await service.get(runId);
    expect(view).toMatchObject({ runId, reportId: 'ISS-STEPS_0001', status: 'reproduced' });
    expect(view?.costUsd).toBeGreaterThan(0);
  });

  it('refuses a second run while one is going', async () => {
    const { service } = setup(blockingCreate());
    const { runId } = await service.start('ISS-STEPS_0001', admin);
    await expect(service.start('ISS-STEPS_0001', admin)).rejects.toMatchObject({ code: 'busy' });
    await service.stop(runId);
    await finished(runId);
  });

  it('marks a stale running run failed and starts a new one', async () => {
    const { ReplayRun } = createModels(mongoose);
    const stale = await ReplayRun.create({
      reportId: 'ISS-STEPS_0001',
      startedBy: new Types.ObjectId(admin),
      status: 'running',
      startedAt: new Date(Date.now() - 10 * 60 * 1000),
    });
    const create = jest.fn().mockResolvedValue(message([]));
    const { service } = setup(create);
    const { runId } = await service.start('ISS-STEPS_0001', admin);
    await finished(runId);
    const old = await ReplayRun.findById(stale._id).lean();
    expect(old?.status).toBe('failed');
    expect(old?.error).toBe('The server restarted during this run.');
  });

  it('stops when Claude ends without a verdict', async () => {
    const { service, browser } = setup(
      jest.fn().mockResolvedValue(message([{ type: 'text', text: 'Done.' }])),
    );
    const { runId } = await service.start('ISS-STEPS_0001', admin);
    const run = await finished(runId);
    expect(run.status).toBe('failed');
    expect(run.error).toBe('Claude stopped without a verdict.');
    expect(browser.close).toHaveBeenCalled();
  });

  it('stop() ends the run as stopped and closes the browser', async () => {
    const { service, browser, deps } = setup(blockingCreate());
    const { runId } = await service.start('ISS-STEPS_0001', admin);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await service.stop(runId)).toBe(true);
    const run = await finished(runId);
    expect(run.status).toBe('stopped');
    expect(browser.close).toHaveBeenCalled();
    expect(deps.deleteUserAgents).toHaveBeenCalled();
  });

  it('the cost cap stops the run', async () => {
    const create = jest.fn().mockResolvedValue(message([browserCall('t1')], 1_000_000));
    const { service, browser } = setup(create);
    const { runId } = await service.start('ISS-STEPS_0001', admin);
    const run = await finished(runId);
    expect(run.status).toBe('stopped');
    expect(run.error).toBe('Stopped at the $3 cost limit.');
    expect(browser.toolResult).not.toHaveBeenCalled();
  });

  it('a failed browser call skips the rest of the turn', async () => {
    const create = jest
      .fn()
      .mockResolvedValueOnce(message([browserCall('t1', 'left_click'), browserCall('t2')]))
      .mockResolvedValueOnce(
        message([
          customCall('t3', 'report_verdict', { reproduced: false, summary: 's', evidence: 'e' }),
        ]),
      );
    const { service, browser } = setup(create);
    browser.toolResult.mockResolvedValueOnce({
      type: 'tool_result',
      tool_use_id: 't1',
      toolset_name: 'browser',
      content: 'Error: ref_3 is stale',
      is_error: true,
    } as never);
    const { runId } = await service.start('ISS-STEPS_0001', admin);
    const run = await finished(runId);
    expect(run.status).toBe('not_reproduced');
    expect(browser.toolResult).toHaveBeenCalledTimes(1);
    const results = create.mock.calls[1][0].messages[2].content;
    expect(results[1]).toEqual({
      type: 'tool_result',
      tool_use_id: 't2',
      toolset_name: 'browser',
      content: NOT_EXECUTED,
      is_error: true,
    });
  });

  it('refuses reports without steps and unknown reports', async () => {
    const { service } = setup(jest.fn());
    await expect(service.start('ISS-EMPTY_0002', admin)).rejects.toMatchObject({
      code: 'no_steps',
    });
    await expect(service.start('ISS-NOPE_0000', admin)).rejects.toBeInstanceOf(ReplayError);
    // a refused start must not leave the service thinking a run is going
    await expect(service.start('ISS-EMPTY_0002', admin)).rejects.toMatchObject({
      code: 'no_steps',
    });
  });

  it('refuses to start without a usable key', async () => {
    const service = createReplayService({ ...makeDeps(), env: {} });
    await expect(service.start('ISS-STEPS_0001', admin)).rejects.toMatchObject({
      code: 'unavailable',
    });
  });

  it('through a proxy such as Microsoft Foundry, leaves out server-side fallbacks', async () => {
    const create = jest.fn().mockResolvedValue(message([]));
    const service = createReplayService({
      ...makeDeps(),
      env: { ...env, ANTHROPIC_REVERSE_PROXY: 'https://example.services.ai.azure.com/anthropic' },
      client: { beta: { messages: { create } } } as never,
      openBrowser: (async () => makeBrowser()) as never,
    });
    const { runId } = await service.start('ISS-STEPS_0001', admin);
    await finished(runId);
    const [params] = create.mock.calls[0];
    expect(params.fallbacks).toBeUndefined();
    expect(params.betas).toBeUndefined();
    expect(params.output_config).toEqual({ effort: 'high' });
  });

  it('sends the model, effort, fallbacks and cache settings, and the report as data', async () => {
    const create = jest.fn().mockResolvedValue(message([]));
    const { service } = setup(create);
    const { runId } = await service.start('ISS-STEPS_0001', admin);
    await finished(runId);
    const [params, options] = create.mock.calls[0];
    expect(params).toMatchObject({
      model: 'claude-opus-5-5',
      max_tokens: 16000,
      output_config: { effort: 'high' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      cache_control: { type: 'ephemeral' },
    });
    expect(params.thinking).toBeUndefined();
    expect(params.tool_choice).toBeUndefined();
    expect(params.tools.map((t: { name: string }) => t.name)).toEqual([
      'browser',
      'mark_step',
      'report_verdict',
    ]);
    expect(params.system).toContain('Replay Bot');
    const first = params.messages[0].content as string;
    expect(first).toContain('<report>');
    expect(first).toContain('3. [api] PATCH /api/agents/agent_7f3 → 500 (2100 ms)');
    expect(first).toContain('Start by opening http://localhost:3080/agents.');
    expect(first).not.toContain(reporter.toString());
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });
});
