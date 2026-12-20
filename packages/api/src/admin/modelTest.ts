import { logger } from '@librechat/data-schemas';
import { EModelEndpoint, extractEnvVariable, COURSE_AGENT_PROVIDER } from 'librechat-data-provider';
import type { AppConfig } from '@librechat/data-schemas';
import type {
  AdminModelTestAnswer,
  AdminModelTestResult,
  AdminModelTestRequest,
} from 'librechat-data-provider';
import { generateShortLivedToken } from '~/crypto/jwt';
import { searchRagFiles } from '~/files/rag';

export const MODEL_TEST_ENDPOINT = 'Azure OpenAI';
export const MODEL_TEST_MAX_QUESTIONS = 5;
export const MODEL_TEST_QUESTION_MAX = 500;
const INSTRUCTIONS_MAX = 20000;
const ANSWER_MAX_TOKENS = 1500;
const CALL_TIMEOUT_MS = 90_000;
const PASSAGES_PER_QUESTION = 8;

export interface ModelTestEndpoint {
  /** The agent provider this endpoint serves, e.g. `Azure OpenAI` or `anthropic`. */
  provider: string;
  baseURL: string;
  apiKey: string;
  models: string[];
  /** `anthropic` speaks the Messages API; anything else is OpenAI chat completions. */
  format?: 'anthropic';
}

export interface ModelTestInput {
  agentId?: string;
  instructions: string;
  models: [string, string];
  /** The endpoint each side's model runs on. */
  endpoints: [ModelTestEndpoint, ModelTestEndpoint];
  questions: string[];
  /** One prompt per side; when set, `instructions` is unused and the models may match. */
  prompts?: [string, string];
}

/** Reads one custom endpoint (Azure OpenAI unless named); `null` when it is not usable. */
export function modelTestEndpointFromConfig(
  appConfig: AppConfig,
  name: string = MODEL_TEST_ENDPOINT,
): ModelTestEndpoint | null {
  const endpoint = (appConfig.endpoints?.[EModelEndpoint.custom] ?? []).find(
    (candidate) => candidate.name === name,
  );
  const baseURL = extractEnvVariable(endpoint?.baseURL ?? '');
  const apiKey = extractEnvVariable(endpoint?.apiKey ?? '');
  const models = endpoint?.models?.default ?? [];
  if (!baseURL || !apiKey || baseURL.startsWith('${') || apiKey.startsWith('${')) {
    return null;
  }
  return {
    provider: name,
    baseURL: baseURL.replace(/\/$/, ''),
    apiKey,
    models: models.flatMap((model) => (typeof model === 'string' ? [model] : [model.name])),
  };
}

/** Claude through `ANTHROPIC_REVERSE_PROXY` (the Azure Foundry resource) or api.anthropic.com. */
export function anthropicTestEndpoint(
  env: Record<string, string | undefined> = process.env,
): ModelTestEndpoint | null {
  const apiKey = env.ANTHROPIC_API_KEY ?? '';
  const models = (env.ANTHROPIC_MODELS ?? '')
    .split(',')
    .map((model) => model.trim())
    .filter(Boolean);
  if (!apiKey || apiKey === 'user_provided' || models.length === 0) {
    return null;
  }
  const baseURL = env.ANTHROPIC_REVERSE_PROXY || 'https://api.anthropic.com';
  return {
    provider: EModelEndpoint.anthropic,
    baseURL: baseURL.replace(/\/$/, ''),
    apiKey,
    models,
    format: 'anthropic',
  };
}

/** Every endpoint Test models can compare: OpenAI, the Gies course model and Claude. */
export function modelTestEndpointsFromConfig(appConfig: AppConfig): ModelTestEndpoint[] {
  return [
    modelTestEndpointFromConfig(appConfig),
    modelTestEndpointFromConfig(appConfig, COURSE_AGENT_PROVIDER),
    modelTestEndpointFromConfig(appConfig, 'Azure xAI'),
    anthropicTestEndpoint(),
  ].filter((endpoint): endpoint is ModelTestEndpoint => endpoint != null);
}

/**
 * Returns the parsed input, or the reason it was rejected. Each side may name its provider;
 * without one it runs on Azure OpenAI, which is what the prompt builder's Compare sends.
 */
export function parseModelTestBody(
  raw: unknown,
  endpoints: ModelTestEndpoint[],
): ModelTestInput | string {
  const body =
    raw != null && typeof raw === 'object' ? (raw as Partial<AdminModelTestRequest>) : undefined;
  const rawPrompts: unknown[] | undefined = Array.isArray(body?.prompts) ? body.prompts : undefined;
  let prompts: [string, string] | undefined;
  if (rawPrompts != null) {
    const [left, right] = rawPrompts;
    if (rawPrompts.length !== 2 || typeof left !== 'string' || typeof right !== 'string') {
      return 'Send two prompts';
    }
    if (left.trim() === right.trim()) {
      return 'Pick two different prompts';
    }
    prompts = [left.slice(0, INSTRUCTIONS_MAX), right.slice(0, INSTRUCTIONS_MAX)];
  }
  const models: unknown[] | undefined = Array.isArray(body?.models) ? body.models : undefined;
  const providers: unknown[] = Array.isArray(body?.providers)
    ? body.providers
    : [MODEL_TEST_ENDPOINT, MODEL_TEST_ENDPOINT];
  if (
    models == null ||
    models.length !== 2 ||
    providers.length !== 2 ||
    (prompts == null && models[0] === models[1] && providers[0] === providers[1])
  ) {
    return 'Pick two different models';
  }
  const [first, second] = models;
  const endpointFor = (provider: unknown, model: unknown) =>
    endpoints.find(
      (endpoint) =>
        endpoint.provider === provider &&
        typeof model === 'string' &&
        endpoint.models.includes(model),
    );
  const firstEndpoint = endpointFor(providers[0], first);
  const secondEndpoint = endpointFor(providers[1], second);
  if (
    typeof first !== 'string' ||
    typeof second !== 'string' ||
    firstEndpoint == null ||
    secondEndpoint == null
  ) {
    return 'Unknown model';
  }
  const rawQuestions: unknown[] = Array.isArray(body?.questions) ? body.questions : [];
  const questions = rawQuestions.length
    ? rawQuestions
        .filter((question): question is string => typeof question === 'string')
        .map((question) => question.trim())
        .filter(Boolean)
    : [];
  if (questions.length === 0 || questions.length > MODEL_TEST_MAX_QUESTIONS) {
    return `Add between 1 and ${MODEL_TEST_MAX_QUESTIONS} questions`;
  }
  if (questions.some((question) => question.length > MODEL_TEST_QUESTION_MAX)) {
    return `Keep each question under ${MODEL_TEST_QUESTION_MAX} characters`;
  }
  const instructions = typeof body?.instructions === 'string' ? body.instructions : '';
  const agentId = typeof body?.agent_id === 'string' && body.agent_id ? body.agent_id : undefined;
  return {
    agentId,
    instructions: instructions.slice(0, INSTRUCTIONS_MAX),
    models: [first, second],
    endpoints: [firstEndpoint, secondEndpoint],
    questions,
    prompts,
  };
}

/**
 * The same search the `file_search` tool makes, scoped to the agent's entity id,
 * so a test sees the passages a student's question would retrieve.
 */
export async function searchAgentDocuments(params: {
  userId: string;
  agentId: string;
  fileIds: string[];
  query: string;
}): Promise<string> {
  if (!process.env.RAG_API_URL || params.fileIds.length === 0) {
    return '';
  }
  const hits = await searchRagFiles({
    token: generateShortLivedToken(params.userId),
    userId: params.userId,
    entityId: params.agentId,
    fileIds: params.fileIds,
    query: params.query,
    limit: PASSAGES_PER_QUESTION,
  });
  return (hits ?? [])
    .map(
      ([doc]) =>
        `File: ${doc.metadata.source?.split('/').pop() ?? ''}\nContent: ${doc.page_content}`,
    )
    .join('\n---\n');
}

/** Earlier turns of a conversation, sent before the question. */
export type TestModelTurn = { role: 'user' | 'assistant'; content: string };

type TestCall = {
  endpoint: ModelTestEndpoint;
  model: string;
  system: string;
  question: string;
  history?: TestModelTurn[];
};

/** Reasoning some models (the Gies course model) put before their answer. */
export function stripReasoning(text: string): string {
  return text.replace(/^[\s\S]*?<\/think>/, '').trim();
}

function requestFor({ endpoint, model, system, question, history }: TestCall): {
  url: string;
  init: RequestInit;
} {
  const messages = [...(history ?? []), { role: 'user', content: question }];
  if (endpoint.format === 'anthropic') {
    return {
      url: `${endpoint.baseURL}/v1/messages`,
      init: {
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': endpoint.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: ANSWER_MAX_TOKENS,
          ...(system ? { system } : {}),
          messages,
        }),
      },
    };
  }
  /** ponytail: Azure's reasoning models refuse `max_tokens`; other OpenAI-style servers may not know the newer name. */
  const limit =
    endpoint.provider === MODEL_TEST_ENDPOINT
      ? { max_completion_tokens: ANSWER_MAX_TOKENS }
      : { max_tokens: ANSWER_MAX_TOKENS };
  return {
    url: `${endpoint.baseURL}/chat/completions`,
    init: {
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${endpoint.apiKey}` },
      body: JSON.stringify({
        model,
        ...limit,
        messages: [...(system ? [{ role: 'system', content: system }] : []), ...messages],
      }),
    },
  };
}

type CompletionBody = {
  choices?: { message?: { content?: string | null } }[];
  content?: { type?: string; text?: string }[];
};

function answerText(endpoint: ModelTestEndpoint, data: CompletionBody): string {
  if (endpoint.format === 'anthropic') {
    return (data.content ?? [])
      .filter((block) => block.type === 'text')
      .map((block) => block.text ?? '')
      .join('');
  }
  return stripReasoning(data.choices?.[0]?.message?.content ?? '');
}

/** One model call; errors come back as the answer's `error`, never thrown. */
export async function callTestModel(params: TestCall): Promise<AdminModelTestAnswer> {
  const { endpoint, model } = params;
  const started = Date.now();
  const base = { model, provider: endpoint.provider };
  try {
    const { url, init } = requestFor(params);
    const response = await fetch(url, {
      ...init,
      method: 'POST',
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
    const ms = Date.now() - started;
    if (!response.ok) {
      logger.warn(`[modelTest] ${model} returned ${response.status}`);
      return { ...base, text: '', ms, error: `The model returned ${response.status}` };
    }
    const data = (await response.json()) as CompletionBody;
    return { ...base, text: answerText(endpoint, data), ms };
  } catch (error) {
    logger.warn(`[modelTest] ${model} call failed`, error);
    return {
      ...base,
      text: '',
      ms: Date.now() - started,
      error: 'The model could not be reached or timed out',
    };
  }
}

/** The agent's prompt as a real run builds it: instructions, then the document context. */
export function buildTestSystemPrompt(instructions: string, ...contexts: string[]): string {
  const parts = [instructions.trim(), ...contexts.map((context) => context.trim())];
  return parts.filter(Boolean).join('\n\n');
}

export function formatPassages(passages: string): string {
  return passages ? `Relevant passages from the attached documents:\n${passages}` : '';
}

export async function runModelTest(params: {
  input: ModelTestInput;
  inlineContext: string;
  passagesFor: (question: string) => Promise<string>;
  ask: (
    endpoint: ModelTestEndpoint,
    model: string,
    system: string,
    question: string,
  ) => Promise<AdminModelTestAnswer>;
}): Promise<AdminModelTestResult[]> {
  const { input, inlineContext, passagesFor, ask } = params;
  return Promise.all(
    input.questions.map(async (question) => {
      const passages = formatPassages(await passagesFor(question));
      const answers = await Promise.all(
        input.models.map((model, side) =>
          ask(
            input.endpoints[side],
            model,
            buildTestSystemPrompt(
              input.prompts?.[side] ?? input.instructions,
              inlineContext,
              passages,
            ),
            question,
          ),
        ),
      );
      return { question, answers };
    }),
  );
}
