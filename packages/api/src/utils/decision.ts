import { logger } from '@librechat/data-schemas';

/** Microsoft-Decision-1.1 on GiesChat's Azure resource: a classifier that picks, never writes. */
const DECISION_URL =
  process.env.DECISION_URL ??
  'https://ashleyn4-7611-resource.cognitiveservices.azure.com/providers/microsoft/v1/systemone';
const DECISION_DEPLOYMENT = 'decision-1-1';

export type DecisionChoice = {
  type: 'choice';
  instructions: string;
  criteria: Record<string, string>;
};

/** An image the `state` text refers to as `image:<name>`. */
export type DecisionImage = { type: 'image'; format: 'png' | 'jpeg'; data_base64: string };

type DecisionReply = { answers?: Record<string, { choice?: string } | undefined> };

/**
 * The option Decision-1.1 picks for one `choice` question, or null: no key, an error, a
 * timeout, an abort or an answer outside the question's criteria.
 */
export async function askDecision({
  label,
  name,
  question,
  state,
  assets,
  timeoutMs,
  signal,
}: {
  label: string;
  name: string;
  question: DecisionChoice;
  state: string;
  assets?: Record<string, DecisionImage>;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<string | null> {
  const key = process.env.AZURE_OPENAI_API_KEY;
  if (!key) {
    return null;
  }
  const timeout = AbortSignal.timeout(timeoutMs);
  try {
    const res = await fetch(DECISION_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'api-key': key },
      body: JSON.stringify({
        model: DECISION_DEPLOYMENT,
        state,
        questions: { [name]: question },
        ...(assets ? { assets } : {}),
      }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!res.ok) {
      logger.warn(`[${label}] Decision-1.1 answered ${res.status}`);
      return null;
    }
    const choice = ((await res.json()) as DecisionReply).answers?.[name]?.choice;
    return choice != null && Object.hasOwn(question.criteria, choice) ? choice : null;
  } catch (error) {
    logger.warn(`[${label}] Decision-1.1 unavailable: ${(error as Error).message}`);
    return null;
  }
}
