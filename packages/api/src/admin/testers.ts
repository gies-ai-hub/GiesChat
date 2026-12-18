import { PrincipalType } from 'librechat-data-provider';
import { logger, SystemCapabilities, isValidObjectIdString } from '@librechat/data-schemas';
import type {
  IUser,
  AuditAction,
  ISystemGrant,
  SystemCapability,
  RecordAuditEntryInput,
} from '@librechat/data-schemas';
import type { AdminTester, AdminTestersResponse } from 'librechat-data-provider';
import type { Response } from 'express';
import type { ServerRequest } from '~/types/http';

const TESTER = SystemCapabilities.TEST_FEATURES;
const ILLINOIS_EMAIL = /^[^@\s]+@illinois\.edu$/;

export interface TesterDeps {
  /** Holds `manage:agents`: the admins who see the dashboard's Admin tab. */
  isAgentAdmin: (user: IUser) => Promise<boolean>;
  listUserIdsWithCapability: (capability: SystemCapability) => Promise<string[]>;
  findUser: (filter: { email: string } | { _id: string }, fields: string) => Promise<IUser | null>;
  findUsers: (filter: { _id: { $in: string[] } }, fields: string) => Promise<IUser[]>;
  grantCapability: (params: {
    principalType: PrincipalType;
    principalId: string;
    capability: SystemCapability;
    grantedBy?: string;
  }) => Promise<{ grant: ISystemGrant | null; created: boolean }>;
  revokeCapability: (params: {
    principalType: PrincipalType;
    principalId: string;
    capability: SystemCapability;
  }) => Promise<{ deletedCount: number }>;
  recordAuditEntry?: (input: RecordAuditEntryInput) => Promise<void>;
}

const callerId = (user: IUser): string => String(user._id ?? user.id);

const toTester = (user: IUser): AdminTester => ({
  id: String(user._id),
  name: user.name || user.username || user.email,
  email: user.email,
});

/**
 * Who holds `test:features`, and adding or removing them. Admins (`manage:agents`) only; a
 * grant is per person, so being an admin never makes someone a tester.
 */
type TesterHandler = (req: ServerRequest, res: Response) => Promise<Response | undefined>;

export function createTesterHandlers(deps: TesterDeps): {
  listTesters: TesterHandler;
  addTester: TesterHandler;
  removeTester: TesterHandler;
} {
  const {
    isAgentAdmin,
    listUserIdsWithCapability,
    findUser,
    findUsers,
    grantCapability,
    revokeCapability,
    recordAuditEntry,
  } = deps;

  const audit = async (caller: IUser, action: AuditAction, target: AdminTester) => {
    try {
      await recordAuditEntry?.({
        action,
        outcome: 'success',
        severity: 'warning',
        actor: { type: 'user', id: callerId(caller), name: caller.name || caller.email },
        target: { type: PrincipalType.USER, id: target.id, name: target.email },
        metadata: { capability: TESTER },
      });
    } catch (error) {
      logger.error('[adminTesters] audit write failed', error);
    }
  };

  /** The caller when they may manage testers; otherwise the response has already been sent. */
  const admin = async (req: ServerRequest, res: Response): Promise<IUser | null> => {
    const caller = req.user;
    if (caller == null) {
      res.status(401).json({ error: 'Unauthorized' });
      return null;
    }
    if (!(await isAgentAdmin(caller))) {
      res.status(403).json({ error: 'Only admins can manage testers' });
      return null;
    }
    return caller;
  };

  async function listTesters(req: ServerRequest, res: Response) {
    try {
      if ((await admin(req, res)) == null) {
        return;
      }
      const ids = (await listUserIdsWithCapability(TESTER)).filter(isValidObjectIdString);
      const users = ids.length ? await findUsers({ _id: { $in: ids } }, 'name username email') : [];
      const testers = users.map(toTester).sort((a, b) => a.name.localeCompare(b.name));
      return res.json({ testers } satisfies AdminTestersResponse);
    } catch (error) {
      logger.error('[adminTesters] list error:', error);
      return res.status(500).json({ error: 'Could not load testers' });
    }
  }

  async function addTester(req: ServerRequest, res: Response) {
    try {
      const caller = await admin(req, res);
      if (caller == null) {
        return;
      }
      const raw: unknown = (req.body as { email?: unknown } | undefined)?.email;
      const email = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
      if (!ILLINOIS_EMAIL.test(email)) {
        return res.status(400).json({ error: 'Enter an @illinois.edu address' });
      }
      const user = await findUser({ email }, 'name username email');
      if (user == null) {
        return res.status(404).json({ error: 'No GiesChat account uses that address yet' });
      }
      const tester = toTester(user);
      const { created } = await grantCapability({
        principalType: PrincipalType.USER,
        principalId: tester.id,
        capability: TESTER,
        grantedBy: callerId(caller),
      });
      if (created) {
        await audit(caller, 'grant.assigned', tester);
      }
      return res.status(created ? 201 : 200).json({ tester });
    } catch (error) {
      logger.error('[adminTesters] add error:', error);
      return res.status(500).json({ error: 'Could not add the tester' });
    }
  }

  async function removeTester(req: ServerRequest, res: Response) {
    try {
      const caller = await admin(req, res);
      if (caller == null) {
        return;
      }
      const { userId } = req.params;
      if (!isValidObjectIdString(userId)) {
        return res.status(400).json({ error: 'Invalid user id' });
      }
      const { deletedCount } = await revokeCapability({
        principalType: PrincipalType.USER,
        principalId: userId,
        capability: TESTER,
      });
      if (deletedCount === 0) {
        return res.status(404).json({ error: 'That person is not a tester' });
      }
      const user = await findUser({ _id: userId }, 'name username email');
      await audit(
        caller,
        'grant.removed',
        user ? toTester(user) : { id: userId, name: '', email: userId },
      );
      return res.status(204).end();
    } catch (error) {
      logger.error('[adminTesters] remove error:', error);
      return res.status(500).json({ error: 'Could not remove the tester' });
    }
  }

  return { listTesters, addTester, removeTester };
}
