import type { Model, Types } from 'mongoose';
import type { IUser, IAgent, ISystemGrant, MailingMember, IMailingMember } from '~/types';
import { tenantSafeBulkWrite } from '~/utils/tenantBulkWrite';

/** Sign-in is Illinois SSO, so any other address is a test or local account. */
const ILLINOIS = /@illinois\.edu$/i;

export type MailingPerson = Pick<MailingMember, 'email' | 'name' | 'joinedAt' | 'dashboard'> & {
  _id: Types.ObjectId;
};

export interface MailingMethods {
  /** Everyone an update email can reach right now, dashboard users first, then by join date. */
  findMailingPeople(): Promise<MailingPerson[]>;
  /** Brings the stored list up to date: adds new members, drops deleted accounts, keeps ticks. */
  syncMailingList(): Promise<{ added: number; total: number }>;
  /** When the list was last brought up to date; null before the first time. */
  getMailingSyncedAt(): Promise<Date | null>;
  /** Ticks one person as having this update. */
  tickMailingMember(user: Types.ObjectId, updateId: string): Promise<void>;
}

/**
 * Dashboard users hold `access:admin` (directly, the production pattern, or through their
 * role) or are an owner, co-admin or collaborator of a dashboard agent. Guests and
 * non-Illinois accounts are never on the list.
 */
export function createMailingMethods(mongoose: typeof import('mongoose')): MailingMethods {
  const members = () => mongoose.models.MailingMember as Model<IMailingMember>;

  async function findMailingPeople(): Promise<MailingPerson[]> {
    const User = mongoose.models.User as Model<IUser>;
    const Agent = mongoose.models.Agent as Model<IAgent>;
    const SystemGrant = mongoose.models.SystemGrant as Model<ISystemGrant>;
    const [users, grants, agents] = await Promise.all([
      User.find({ email: ILLINOIS, provider: { $ne: 'guest' } }, 'email name role createdAt').lean<
        Pick<IUser, '_id' | 'email' | 'name' | 'role' | 'createdAt'>[]
      >(),
      SystemGrant.find(
        { capability: 'access:admin', tenantId: { $exists: false } },
        'principalType principalId',
      ).lean(),
      Agent.find({ createdVia: 'dashboard' }, 'author coOwners coAdmins collaborators').lean(),
    ]);
    const ids = new Set<string>();
    const roles = new Set<string>();
    for (const grant of grants) {
      if (grant.principalType === 'user') {
        ids.add(String(grant.principalId));
      } else if (grant.principalType === 'role') {
        roles.add(String(grant.principalId));
      }
    }
    for (const agent of agents) {
      const people = [
        agent.author,
        ...(agent.coOwners ?? []),
        ...(agent.coAdmins ?? []),
        ...(agent.collaborators ?? []),
      ];
      for (const id of people) {
        ids.add(String(id));
      }
    }
    return users
      .map((user) => ({
        _id: user._id as Types.ObjectId,
        email: user.email,
        name: user.name,
        joinedAt: user.createdAt,
        dashboard: ids.has(String(user._id)) || roles.has(user.role ?? ''),
      }))
      .sort(
        (a, b) =>
          Number(b.dashboard) - Number(a.dashboard) ||
          (a.joinedAt?.getTime() ?? 0) - (b.joinedAt?.getTime() ?? 0),
      );
  }

  async function syncMailingList(): Promise<{ added: number; total: number }> {
    const people = await findMailingPeople();
    if (people.length === 0) {
      return { added: 0, total: 0 };
    }
    const syncedAt = new Date();
    const { upsertedCount } = await tenantSafeBulkWrite(
      members(),
      people.map(({ _id, email, name, joinedAt, dashboard }) => ({
        updateOne: {
          filter: { user: _id },
          update: { $set: { email, name, joinedAt, dashboard, syncedAt } },
          upsert: true,
        },
      })),
      { ordered: false },
    );
    await members().deleteMany({ user: { $nin: people.map((person) => person._id) } });
    return { added: upsertedCount, total: people.length };
  }

  async function getMailingSyncedAt(): Promise<Date | null> {
    const newest = await members()
      .findOne({}, 'syncedAt')
      .sort({ syncedAt: -1 })
      .lean<Pick<MailingMember, 'syncedAt'>>();
    return newest?.syncedAt ?? null;
  }

  async function tickMailingMember(user: Types.ObjectId, updateId: string): Promise<void> {
    await members().updateOne({ user }, { $set: { lastUpdate: { id: updateId, at: new Date() } } });
  }

  return { findMailingPeople, syncMailingList, getMailingSyncedAt, tickMailingMember };
}
