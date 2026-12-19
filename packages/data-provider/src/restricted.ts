/** The `librechat.yaml` endpoint serving GiesChat's own RL-trained course model, shown as "Gies". */
export const COURSE_AGENT_PROVIDER = 'GiesChat Course Agent';

/**
 * Endpoints only `manage:agents` and `test:features` holders may put an agent on. Anyone who
 * can open such an agent can still chat with it; the gate is on choosing the model.
 */
export const ADMIN_ONLY_PROVIDERS: ReadonlySet<string> = new Set([COURSE_AGENT_PROVIDER]);

/** True when saving `next` would move an agent onto an admin-only provider it is not already on. */
export function needsAgentAdmin(next?: string | null, current?: string | null): boolean {
  return next != null && ADMIN_ONLY_PROVIDERS.has(next) && next !== current;
}

/**
 * Model ids offered only to `test:features` holders: hidden from everyone else's builder and
 * refused on save. Put a model here to try it before professors can pick it; take it out to ship it.
 */
export const TEST_MODELS: ReadonlySet<string> = new Set<string>([]);

/** True when saving `next` would move an agent onto a test model it is not already on. */
export function needsTester(
  next?: string | null,
  current?: string | null,
  testModels: ReadonlySet<string> = TEST_MODELS,
): boolean {
  return next != null && testModels.has(next) && next !== current;
}
