import type { IUser } from '@librechat/data-schemas';
import { createFindOrCreateApiGuest } from './apiGuest';

function store() {
  const users: IUser[] = [];
  return {
    users,
    findUser: jest.fn(
      async (filter: Record<string, unknown>) =>
        users.find((user) =>
          Object.entries(filter).every(([key, value]) => (user as never)[key] === value),
        ) ?? null,
    ),
    createUser: jest.fn(async (data: Partial<IUser>) => {
      const user = { _id: `id-${users.length + 1}`, ...data } as IUser;
      users.push(user);
      return user;
    }),
  };
}

describe('createFindOrCreateApiGuest', () => {
  it('gives each (key, user) its own guest and reuses it', async () => {
    const db = store();
    const find = createFindOrCreateApiGuest(db);
    const guest = async (keyId: string, user: string | null) => (await find(keyId, user)) as IUser;
    const a = await guest('key1', 'student-42');
    const again = await guest('key1', 'student-42');
    const otherKey = await guest('key2', 'student-42');
    const shared = await guest('key1', null);
    expect(again._id).toBe(a._id);
    expect(otherKey._id).not.toBe(a._id);
    expect(shared._id).not.toBe(a._id);
    expect(a).toMatchObject({ provider: 'guest', name: 'App user', emailVerified: true });
    expect(a.email).toMatch(/^api-key1-[0-9a-f]{24}@gieschat\.local$/);
    expect(a.email).not.toContain('student-42');
    expect(db.createUser).toHaveBeenCalledTimes(3);
  });

  it('never matches a non-guest account with the same email', async () => {
    const db = store();
    const find = createFindOrCreateApiGuest(db);
    const guest = async (keyId: string, user: string | null) => (await find(keyId, user)) as IUser;
    const first = await guest('key1', 'x');
    db.users[0] = { ...db.users[0], provider: 'local' } as IUser;
    const second = await guest('key1', 'x');
    expect(db.findUser).toHaveBeenCalledWith({ email: first.email, provider: 'guest' });
    expect(second).not.toBe(db.users[0]);
  });

  it('returns null without creating when create is false', async () => {
    const db = store();
    expect(await createFindOrCreateApiGuest(db)('key1', 'x', false)).toBeNull();
    expect(db.createUser).not.toHaveBeenCalled();
  });

  it('re-reads after a duplicate-key race', async () => {
    const db = store();
    const existing = { _id: 'winner', email: '', provider: 'guest' } as unknown as IUser;
    db.findUser.mockResolvedValueOnce(null).mockResolvedValueOnce(existing);
    db.createUser.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 11000 }));
    expect((await createFindOrCreateApiGuest(db)('key1', 'x'))?._id).toBe('winner');
  });
});
