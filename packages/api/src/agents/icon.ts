import { logger } from '@librechat/data-schemas';

/**
 * FLUX.2 pro on GiesChat's Azure resource. Azure picks the deployment from the body's
 * `model`, not from the path.
 */
const ICON_URL =
  process.env.AGENT_ICON_URL ??
  'https://ashleyn4-7611-resource.cognitiveservices.azure.com/providers/blackforestlabs/v1/flux-2-pro?api-version=preview';
const ICON_DEPLOYMENT = 'flux-2-pro';
const ICON_SIZE = 512;
const ICON_TIMEOUT_MS = 60_000;
const SUBJECT_MAX = 400;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export type AgentIconSubject = { name?: string | null; description?: string | null };

/** Why no icon came back: `busy` (Azure throttled), `blocked` (content filter) or `failed`. */
export type AgentIconFailure = 'busy' | 'blocked' | 'failed';

export class AgentIconError extends Error {
  constructor(readonly reason: AgentIconFailure) {
    super(`Agent icon ${reason}`);
  }
}

const clean = (text?: string | null) => (text ?? '').replace(/\s+/g, ' ').trim();

/** The image prompt, or null without a name. The professor's text only fills in the subject. */
export function iconPrompt({ name, description }: AgentIconSubject): string | null {
  const title = clean(name);
  if (!title) {
    return null;
  }
  const about = clean(description);
  const subject = (about ? `${title}: ${about}` : title).slice(0, SUBJECT_MAX);
  return [
    'Flat vector app icon.',
    `One large, simple, centered symbol for a course assistant about: ${subject}.`,
    'Colors: deep navy #13294B and bright orange #FF5F05 on a plain very light blue background that fills the whole square edge to edge.',
    'Bold simple shapes. No text, no letters, no numbers, no people, no faces, no border, no rounded corners.',
  ].join(' ');
}

const failureFor = (status: number, body: string): AgentIconFailure => {
  if (status === 429) {
    return 'busy';
  }
  return /content|moderat|safety|filter|policy/i.test(body) ? 'blocked' : 'failed';
};

/** One 512x512 PNG for the agent; throws AgentIconError when Azure gives none. */
export async function generateAgentIcon(
  subject: AgentIconSubject,
  { signal }: { signal?: AbortSignal } = {},
): Promise<Buffer> {
  const prompt = iconPrompt(subject);
  const key = process.env.AZURE_OPENAI_API_KEY;
  if (!prompt || !key) {
    throw new AgentIconError('failed');
  }
  const timeout = AbortSignal.timeout(ICON_TIMEOUT_MS);
  const res = await fetch(ICON_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: ICON_DEPLOYMENT,
      prompt,
      width: ICON_SIZE,
      height: ICON_SIZE,
      output_format: 'png',
      n: 1,
    }),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  }).catch((error: Error) => {
    logger.warn(`[agentIcon] request failed: ${error.message}`);
    throw new AgentIconError('failed');
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    logger.warn(`[agentIcon] FLUX answered ${res.status}: ${body.slice(0, 300)}`);
    throw new AgentIconError(failureFor(res.status, body));
  }
  const reply = (await res.json().catch(() => null)) as {
    data?: Array<{ b64_json?: string }>;
  } | null;
  const image = Buffer.from(reply?.data?.[0]?.b64_json ?? '', 'base64');
  if (!image.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    logger.warn('[agentIcon] FLUX returned no PNG');
    throw new AgentIconError('failed');
  }
  return image;
}

/**
 * Several icons drawn in parallel so the professor can pick one. Keeps whatever succeeded;
 * only when every call fails does it throw, with the first failure's reason.
 */
export async function generateAgentIcons(
  subject: AgentIconSubject,
  count: number,
  options: { signal?: AbortSignal } = {},
): Promise<Buffer[]> {
  const results = await Promise.allSettled(
    Array.from({ length: count }, () => generateAgentIcon(subject, options)),
  );
  const images = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
  if (images.length > 0) {
    return images;
  }
  const failure = results.find((result) => result.status === 'rejected');
  const reason = failure?.status === 'rejected' ? failure.reason : null;
  throw reason instanceof AgentIconError ? reason : new AgentIconError('failed');
}
