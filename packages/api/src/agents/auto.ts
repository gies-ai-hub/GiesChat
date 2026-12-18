import { logger } from '@librechat/data-schemas';

/** Microsoft-Decision-1.1 on GiesChat's Azure resource: a classifier that picks, never writes. */
const DECISION_URL =
  process.env.DECISION_URL ??
  'https://ashleyn4-7611-resource.cognitiveservices.azure.com/providers/microsoft/v1/systemone';
const DECISION_DEPLOYMENT = 'decision-1-1';
const TIMEOUT_MS = 1000;
const MAX_CHARS = 4000;

/** Auto picks between models on this endpoint only, so a pick never changes the provider. */
export const AUTO_PROVIDER = 'Azure OpenAI';
export const AUTO_MODELS = { fast: 'gpt-6-luna', deep: 'gpt-6.2-sol' } as const;

const QUESTIONS = {
  model: {
    type: 'choice',
    instructions: "Which model should answer the student's latest message?",
    criteria: {
      fast: 'Simple lookup, greeting, short factual question, formatting, rewording, or a question answered directly by course documents',
      deep: 'Multi-step reasoning, math, finance calculations, coding, case analysis, essay feedback, or long synthesis across sources',
    },
  },
};

type DecisionReply = { answers?: { model?: { choice?: string } } };

const clip = (text: string) => text.slice(0, MAX_CHARS);

const stateFor = (latest: string, previous?: string) =>
  previous?.trim()
    ? `Previous student message: ${clip(previous)}\nLatest student message: ${clip(latest)}`
    : `Student message: ${clip(latest)}`;

const isChoice = (choice: unknown): choice is keyof typeof AUTO_MODELS =>
  choice === 'fast' || choice === 'deep';

/**
 * The model that should answer this student message, or null to keep the agent's own:
 * no key, no text, an error, a timeout or an answer outside the two choices.
 * ponytail: follows the router's pick as-is; add a confidence threshold if close calls land wrong.
 */
export async function pickAutoModel(latest: string, previous?: string): Promise<string | null> {
  const key = process.env.AZURE_OPENAI_API_KEY;
  if (!key || !latest.trim()) {
    return null;
  }
  try {
    const res = await fetch(DECISION_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'api-key': key },
      body: JSON.stringify({
        model: DECISION_DEPLOYMENT,
        state: stateFor(latest, previous),
        questions: QUESTIONS,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      logger.warn(`[autoModel] Decision model answered ${res.status}; keeping the agent's model`);
      return null;
    }
    const choice = ((await res.json()) as DecisionReply).answers?.model?.choice;
    return isChoice(choice) ? AUTO_MODELS[choice] : null;
  } catch (error) {
    logger.warn("[autoModel] Decision model unavailable; keeping the agent's model", error);
    return null;
  }
}

type ThreadMessage = {
  messageId: string;
  parentMessageId?: string;
  isCreatedByUser?: boolean;
  text?: string;
};

/** The student's message before this one: the nearest user message above `parentMessageId`. */
export function previousStudentText(
  messages: ThreadMessage[],
  parentMessageId?: string,
): string | undefined {
  const byId = new Map(messages.map((message) => [message.messageId, message]));
  let current = parentMessageId ? byId.get(parentMessageId) : undefined;
  for (let hops = 0; current && hops < messages.length; hops++) {
    if (current.isCreatedByUser) {
      return current.text;
    }
    current = current.parentMessageId ? byId.get(current.parentMessageId) : undefined;
  }
  return undefined;
}
