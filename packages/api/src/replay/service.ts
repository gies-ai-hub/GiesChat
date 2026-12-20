import Anthropic from '@anthropic-ai/sdk';
import mongoose, { Types } from 'mongoose';
import { createModels, logger } from '@librechat/data-schemas';
import type {
  BetaMessageParam,
  BetaToolResultBlockParam,
  BetaToolUnion,
  BetaToolUseBlock,
} from '@anthropic-ai/sdk/resources/beta';
import type { IIssueReport, IReplayRun } from '@librechat/data-schemas';
import type {
  TReplayAvailability,
  TReplayRun,
  TReplayStatus,
  TReplayStepResult,
} from 'librechat-data-provider';
import type { ReplayBrowserOptions } from './driver';
import type { ReplayDeps } from './bot';
import { botCookies, cleanupBotData, ensureReplayBot, replayAvailability } from './bot';
import { buildReportMessage, buildSystemPrompt } from './prompt';
import { ReplayBrowser } from './driver';
import { costOf } from './pricing';

export const MAX_TURNS = 40;
export const TIME_LIMIT_MS = 300_000;
export const COST_CAP_USD = 3;
/** A run still "running" this long after it started was cut off by a server restart. */
export const STALE_AFTER_MS = 360_000;
const ACTIONS_KEPT = 200;
const NOT_EXECUTED = 'Not executed: an earlier action in this turn failed.';
const STEP_RESULTS: TReplayStepResult[] = ['done', 'failed_again', 'passed_now', 'not_reached'];

type ReplayErrorCode = 'unavailable' | 'not_found' | 'no_steps' | 'busy';
const STATUS_OF: Record<ReplayErrorCode, number> = {
  unavailable: 503,
  not_found: 404,
  no_steps: 422,
  busy: 409,
};

export class ReplayError extends Error {
  readonly status: number;
  constructor(
    readonly code: ReplayErrorCode,
    message: string,
  ) {
    super(message);
    this.status = STATUS_OF[code];
  }
}

type Browser = Pick<ReplayBrowser, 'toolsetName' | 'toJSON' | 'toolResult' | 'close'>;

export type ReplayServiceDeps = ReplayDeps & {
  client?: Pick<Anthropic, 'beta'>;
  openBrowser?: (opts: ReplayBrowserOptions) => Promise<Browser>;
  env?: NodeJS.ProcessEnv;
};

type Active = {
  runId: string;
  abort: AbortController;
  stopped: boolean;
  timedOut: boolean;
  browser?: Browser;
};

const CUSTOM_TOOLS: BetaToolUnion[] = [
  {
    name: 'mark_step',
    description:
      'Record what happened when you repeated one recorded step from the report. Call it once for each step you repeat or rule out.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        index: { type: 'integer', description: 'The step number from the report.' },
        result: {
          type: 'string',
          enum: STEP_RESULTS,
          description:
            'done: repeated and behaved normally. failed_again: failed the way the report shows. passed_now: failed in the report but works now. not_reached: you could not get to it.',
        },
        note: { type: 'string', description: 'One short sentence on what you saw.' },
      },
      required: ['index', 'result', 'note'],
      additionalProperties: false,
    },
  },
  {
    name: 'report_verdict',
    description:
      'End the rerun with your verdict. Call it once, when the failure has shown or every step has run without it.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        reproduced: {
          type: 'boolean',
          description: 'True if the reported failure happened again.',
        },
        summary: { type: 'string', description: 'Two sentences at most, for an admin.' },
        evidence: {
          type: 'string',
          description: 'The API call and status, or the error text, that shows it.',
        },
      },
      required: ['reproduced', 'summary', 'evidence'],
      additionalProperties: false,
    },
  },
];

const toView = (run: IReplayRun): TReplayRun => ({
  runId: run._id.toString(),
  reportId: run.reportId,
  status: run.status,
  actions: (run.actions ?? []).map((a) => ({ at: a.at.toISOString(), text: a.text })),
  steps: (run.steps ?? []).map(({ index, result, note }) => ({ index, result, note })),
  screenshot: run.screenshot,
  verdict: run.verdict?.summary
    ? {
        reproduced: !!run.verdict.reproduced,
        summary: run.verdict.summary,
        evidence: run.verdict.evidence,
      }
    : undefined,
  error: run.error,
  costUsd: run.usage?.costUsd ?? 0,
  startedAt: run.startedAt.toISOString(),
  finishedAt: run.finishedAt?.toISOString(),
});

const clip = (value: unknown, max: number) => String(value ?? '').slice(0, max);

/**
 * Reruns a bug report: Claude drives a locked-down browser signed in as the Replay Bot through the
 * report's steps and ends with a verdict. One run at a time per server; the run is saved as it goes
 * so admins can watch it by polling get().
 */
export type ReplayService = {
  availability: () => TReplayAvailability;
  start: (reportId: string, adminId: string) => Promise<{ runId: string }>;
  stop: (runId: string) => Promise<boolean>;
  get: (runId: string) => Promise<TReplayRun | null>;
};

export function createReplayService(deps: ReplayServiceDeps): ReplayService {
  const env = deps.env ?? process.env;
  const appUrl = env.REPLAY_APP_URL || `http://localhost:${env.PORT || 3080}`;
  /** GiesChat reaches Claude through Microsoft Foundry when ANTHROPIC_REVERSE_PROXY is set, like its chat. */
  const viaProxy = !!env.ANTHROPIC_REVERSE_PROXY;
  const openBrowser = deps.openBrowser ?? ((opts) => ReplayBrowser.open(opts));
  let client = deps.client;
  // ponytail: one run per process; across several app instances the DB "running" check is the guard
  let active: Active | null = null;

  const models = () => createModels(mongoose);
  const availability = (): TReplayAvailability => replayAvailability(env);

  async function start(reportId: string, adminId: string): Promise<{ runId: string }> {
    if (!availability().available) {
      throw new ReplayError('unavailable', 'Rerun is not available on this server.');
    }
    if (active) {
      throw new ReplayError('busy', 'Another rerun is going. Wait for it or stop it.');
    }
    const claim: Active = {
      runId: '',
      abort: new AbortController(),
      stopped: false,
      timedOut: false,
    };
    active = claim;
    try {
      const { IssueReport, ReplayRun } = models();
      const report = await IssueReport.findOne({ reportId }).lean<IIssueReport>();
      if (!report) {
        throw new ReplayError('not_found', 'Report not found.');
      }
      if (!report.steps?.length) {
        throw new ReplayError('no_steps', 'This report has no recorded steps.');
      }
      const now = new Date();
      await ReplayRun.updateMany(
        { status: 'running', startedAt: { $lt: new Date(now.getTime() - STALE_AFTER_MS) } },
        {
          $set: {
            status: 'failed',
            error: 'The server restarted during this run.',
            finishedAt: now,
          },
        },
      );
      if (await ReplayRun.exists({ status: 'running' })) {
        throw new ReplayError('busy', 'Another rerun is going. Wait for it or stop it.');
      }
      const run = await ReplayRun.create({
        reportId,
        startedBy: new Types.ObjectId(adminId),
        status: 'running',
        startedAt: now,
      });
      claim.runId = run._id.toString();
      client =
        client ??
        new Anthropic({
          apiKey: env.ANTHROPIC_API_KEY,
          baseURL: env.ANTHROPIC_REVERSE_PROXY || undefined,
        });
      void execute(claim, report, client).catch((error) =>
        logger.error('[replay] run crashed', error),
      );
      return { runId: claim.runId };
    } catch (error) {
      active = null;
      throw error;
    }
  }

  async function execute(claim: Active, report: IIssueReport, anthropic: Pick<Anthropic, 'beta'>) {
    const { ReplayRun } = models();
    const runId = claim.runId;
    const save = (update: mongoose.UpdateQuery<IReplayRun>) =>
      ReplayRun.updateOne({ _id: runId }, update).catch((error) =>
        logger.warn('[replay] could not save run progress', error),
      );
    let finished = false;
    const finish = async (status: TReplayStatus, fields: Partial<IReplayRun> = {}) => {
      if (finished) {
        return;
      }
      finished = true;
      await save({ $set: { ...fields, status, finishedAt: new Date() } });
    };

    const usage = {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: 0,
    };
    const steps: IReplayRun['steps'] = [];
    const timer = setTimeout(() => {
      claim.timedOut = true;
      claim.abort.abort();
    }, TIME_LIMIT_MS);
    let botId: string | undefined;

    try {
      botId = await ensureReplayBot(deps);
      const cookies = await botCookies(deps, botId, appUrl);
      try {
        claim.browser = await openBrowser({
          appUrl,
          cookies,
          executablePath: env.REPLAY_CHROMIUM_PATH || undefined,
          onAction: (text) =>
            void save({
              $push: { actions: { $each: [{ at: new Date(), text }], $slice: -ACTIONS_KEPT } },
            }),
          onFrame: (screenshot) => void save({ $set: { screenshot } }),
        });
      } catch (error) {
        logger.error('[replay] could not start the browser', error);
        return await finish('failed', { error: "Couldn't start the browser." });
      }
      const browser = claim.browser;
      const tools = [browser.toJSON() as BetaToolUnion, ...CUSTOM_TOOLS];
      const system = buildSystemPrompt(appUrl);
      const messages: BetaMessageParam[] = [
        { role: 'user', content: buildReportMessage(report, appUrl) },
      ];
      const stepCount = report.steps?.length ?? 0;

      for (let turn = 1; ; turn++) {
        if (claim.abort.signal.aborted) {
          throw new Error('aborted');
        }
        if (turn > MAX_TURNS) {
          return await finish('failed', { error: `Stopped after ${MAX_TURNS} turns.` });
        }
        const response = await anthropic.beta.messages.create(
          {
            model: 'claude-opus-5-5',
            max_tokens: 16000,
            output_config: { effort: 'high' },
            // Server-side fallbacks exist on the Claude API only; Foundry and other proxies reject them.
            ...(viaProxy
              ? {}
              : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }),
            cache_control: { type: 'ephemeral' },
            system,
            tools,
            messages,
          },
          { signal: claim.abort.signal },
        );
        usage.inputTokens += response.usage.input_tokens;
        usage.outputTokens += response.usage.output_tokens;
        usage.cacheReadTokens += response.usage.cache_read_input_tokens ?? 0;
        usage.cacheWriteTokens += response.usage.cache_creation_input_tokens ?? 0;
        usage.costUsd += costOf(response.usage);
        await save({ $set: { usage } });
        if (usage.costUsd > COST_CAP_USD) {
          return await finish('stopped', { error: `Stopped at the $${COST_CAP_USD} cost limit.` });
        }
        if (response.stop_reason === 'refusal') {
          return await finish('failed', { error: 'Claude declined to continue.' });
        }
        messages.push({ role: 'assistant', content: response.content });

        const calls = response.content.filter(
          (block): block is BetaToolUseBlock => block.type === 'tool_use',
        );
        if (calls.length === 0) {
          return await finish('failed', { error: 'Claude stopped without a verdict.' });
        }

        const results: BetaToolResultBlockParam[] = [];
        let failed = false;
        let verdict: IReplayRun['verdict'] | undefined;
        for (const call of calls) {
          const input = call.input as Record<string, unknown>;
          if (call.toolset_name === browser.toolsetName) {
            if (failed) {
              results.push({
                type: 'tool_result',
                tool_use_id: call.id,
                toolset_name: call.toolset_name,
                content: NOT_EXECUTED,
                is_error: true,
              });
              continue;
            }
            const result = await browser.toolResult(call);
            failed = result.is_error === true;
            results.push(result);
          } else if (call.name === 'mark_step') {
            const index = Number(input.index);
            const result = input.result as TReplayStepResult;
            if (
              !Number.isInteger(index) ||
              index < 1 ||
              index > stepCount ||
              !STEP_RESULTS.includes(result)
            ) {
              results.push({
                type: 'tool_result',
                tool_use_id: call.id,
                content: `Use a step number from 1 to ${stepCount}.`,
                is_error: true,
              });
              continue;
            }
            const at = steps.findIndex((step) => step.index === index);
            const entry = { index, result, note: clip(input.note, 300) };
            if (at >= 0) {
              steps[at] = entry;
            } else {
              steps.push(entry);
            }
            await save({ $set: { steps } });
            results.push({ type: 'tool_result', tool_use_id: call.id, content: 'Recorded.' });
          } else if (call.name === 'report_verdict') {
            verdict = {
              reproduced: input.reproduced === true,
              summary: clip(input.summary, 2000),
              evidence: clip(input.evidence, 2000),
            };
            results.push({ type: 'tool_result', tool_use_id: call.id, content: 'Recorded.' });
          } else {
            results.push({
              type: 'tool_result',
              tool_use_id: call.id,
              content: `There is no tool named ${call.name}.`,
              is_error: true,
            });
          }
        }
        if (verdict) {
          return await finish(verdict.reproduced ? 'reproduced' : 'not_reproduced', { verdict });
        }
        messages.push({ role: 'user', content: results });
      }
    } catch (error) {
      if (claim.stopped) {
        await finish('stopped', { error: 'Stopped by an admin.' });
      } else if (claim.timedOut) {
        await finish('failed', { error: `Stopped after ${TIME_LIMIT_MS / 60_000} minutes.` });
      } else {
        logger.error('[replay] run failed', error);
        const message = error instanceof Error ? error.message : String(error);
        await finish('failed', { error: `The rerun failed: ${clip(message, 300)}` });
      }
    } finally {
      clearTimeout(timer);
      await claim.browser?.close().catch(() => undefined);
      if (botId) {
        await cleanupBotData(deps, botId);
      }
      if (active === claim) {
        active = null;
      }
    }
  }

  async function stop(runId: string): Promise<boolean> {
    if (active && active.runId === runId) {
      active.stopped = true;
      active.abort.abort();
      await active.browser?.close().catch(() => undefined);
      return true;
    }
    if (!Types.ObjectId.isValid(runId)) {
      return false;
    }
    // A run this server isn't driving (cut off by a restart): mark it so new runs can start.
    const { ReplayRun } = models();
    const result = await ReplayRun.updateOne(
      { _id: runId, status: 'running' },
      { $set: { status: 'stopped', error: 'Stopped by an admin.', finishedAt: new Date() } },
    );
    return result.modifiedCount > 0;
  }

  async function get(runId: string): Promise<TReplayRun | null> {
    if (!Types.ObjectId.isValid(runId)) {
      return null;
    }
    const run = await models().ReplayRun.findById(runId).lean<IReplayRun>();
    return run ? toView(run) : null;
  }

  return { availability, start, stop, get };
}
