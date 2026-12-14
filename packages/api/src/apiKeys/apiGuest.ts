import { createHash } from 'node:crypto';
import { SystemRoles } from 'librechat-data-provider';
import type { IUser } from '@librechat/data-schemas';

const GUEST_PROVIDER = 'guest';

export interface ApiGuestDeps {
  findUser: (filter: Record<string, unknown>) => Promise<IUser | null>;
  createUser: (data: Partial<IUser>) => Promise<IUser>;
}

/**
 * Users of an app key without Illinois sign-in chat as guests, as public Embed visitors do.
 * One guest per (key, the app's `user`); the id is hashed so an app's user ids (often emails)
 * are never stored. A guest has no password and no SSO link, so it can never sign in.
 */
export function createFindOrCreateApiGuest(
  deps: ApiGuestDeps,
): (keyId: string, user: string | null, create?: boolean) => Promise<IUser | null> {
  return async (keyId, user, create = true) => {
    const digest = createHash('sha256')
      .update(user ?? '')
      .digest('hex')
      .slice(0, 24);
    const email = `api-${keyId}-${digest}@gieschat.local`;
    const filter = { email, provider: GUEST_PROVIDER };
    const found = await deps.findUser(filter);
    if (found != null || !create) {
      return found;
    }
    try {
      return await deps.createUser({
        provider: GUEST_PROVIDER,
        email,
        username: `app-${digest.slice(0, 8)}`,
        name: 'App user',
        role: SystemRoles.USER,
        emailVerified: true,
      });
    } catch (error) {
      const raced =
        (error as { code?: number } | null)?.code === 11000 ? await deps.findUser(filter) : null;
      if (raced == null) {
        throw error;
      }
      return raced;
    }
  };
}
