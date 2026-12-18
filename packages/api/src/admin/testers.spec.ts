import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { PrincipalType, SystemRoles } from 'librechat-data-provider';
import { createModels, createMethods, SystemCapabilities } from '@librechat/data-schemas';
import type { IUser } from '@librechat/data-schemas';
import type { Response } from 'express';
import type { ServerRequest } from '~/types/http';
import { createTesterHandlers } from './testers';

jest.mock('@librechat/data-schemas', () => ({
  ...jest.requireActual('@librechat/data-schemas'),
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

let mongoServer: MongoMemoryServer;
let db: ReturnType<typeof createMethods>;
let admin: IUser;
let professor: IUser;

type Captured = { status: number; body: unknown };

function call(
  handler: (req: ServerRequest, res: Response) => Promise<unknown>,
  req: Partial<ServerRequest>,
): Promise<Captured> {
  const captured: Captured = { status: 200, body: undefined };
  const res = {
    status(code: number) {
      captured.status = code;
      return this;
    },
    json(body: unknown) {
      captured.body = body;
      return this;
    },
    end() {
      return this;
    },
  } as unknown as Response;
  return handler(req as ServerRequest, res).then(() => captured);
}

const isAgentAdmin = jest.fn(async (user: IUser) => String(user._id) === String(admin._id));
const recordAuditEntry = jest.fn(async () => undefined);

const handlers = () =>
  createTesterHandlers({
    isAgentAdmin,
    listUserIdsWithCapability: db.listUserIdsWithCapability,
    findUser: db.findUser,
    findUsers: db.findUsers,
    grantCapability: db.grantCapability,
    revokeCapability: db.revokeCapability,
    recordAuditEntry,
  });

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  createModels(mongoose);
  db = createMethods(mongoose);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await mongoose.connection.dropDatabase();
  recordAuditEntry.mockClear();
  admin = (await db.createUser(
    { name: 'Ash Castelino', email: 'ash@illinois.edu', provider: 'openid' },
    undefined,
    true,
    true,
  )) as IUser;
  professor = (await db.createUser(
    { name: 'Hanu Tyagi', email: 'hanu@illinois.edu', provider: 'openid' },
    undefined,
    true,
    true,
  )) as IUser;
});

describe('tester handlers', () => {
  it('lets an admin add a tester by email, list them and remove them', async () => {
    const { addTester, listTesters, removeTester } = handlers();

    const added = await call(addTester, { user: admin, body: { email: ' Hanu@Illinois.edu ' } });
    expect(added.status).toBe(201);
    const id = String(professor._id);
    expect(added.body).toEqual({ tester: { id, name: 'Hanu Tyagi', email: 'hanu@illinois.edu' } });
    expect(await db.listUserIdsWithCapability(SystemCapabilities.TEST_FEATURES)).toEqual([id]);

    const listed = await call(listTesters, { user: admin });
    expect(listed.body).toEqual({
      testers: [{ id, name: 'Hanu Tyagi', email: 'hanu@illinois.edu' }],
    });

    const again = await call(addTester, { user: admin, body: { email: 'hanu@illinois.edu' } });
    expect(again.status).toBe(200);
    expect(recordAuditEntry).toHaveBeenCalledTimes(1);

    const removed = await call(removeTester, { user: admin, params: { userId: id } });
    expect(removed.status).toBe(204);
    expect(recordAuditEntry).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: 'grant.removed' }),
    );
    expect((await call(listTesters, { user: admin })).body).toEqual({ testers: [] });
    expect((await call(removeTester, { user: admin, params: { userId: id } })).status).toBe(404);
  });

  it('refuses anyone who is not an admin', async () => {
    const { addTester, listTesters, removeTester } = handlers();
    const id = String(admin._id);

    expect((await call(listTesters, { user: professor })).status).toBe(403);
    expect(
      (await call(addTester, { user: professor, body: { email: 'hanu@illinois.edu' } })).status,
    ).toBe(403);
    expect((await call(removeTester, { user: professor, params: { userId: id } })).status).toBe(
      403,
    );
    expect(await db.listUserIdsWithCapability(SystemCapabilities.TEST_FEATURES)).toEqual([]);
  });

  it('refuses addresses that are not Illinois or have no account', async () => {
    const { addTester } = handlers();

    const outside = await call(addTester, { user: admin, body: { email: 'hanu@gmail.com' } });
    expect(outside.status).toBe(400);
    const unknown = await call(addTester, { user: admin, body: { email: 'nobody@illinois.edu' } });
    expect(unknown.status).toBe(404);
    expect(await db.listUserIdsWithCapability(SystemCapabilities.TEST_FEATURES)).toEqual([]);
  });

  it('never seeds test:features onto the ADMIN role', async () => {
    await db.seedSystemGrants();
    expect(await db.listUserIdsWithCapability(SystemCapabilities.TEST_FEATURES)).toEqual([]);
    const adminRole = await db.getCapabilitiesForPrincipal({
      principalType: PrincipalType.ROLE,
      principalId: SystemRoles.ADMIN,
    });
    expect(adminRole.map((grant) => grant.capability)).not.toContain(
      SystemCapabilities.TEST_FEATURES,
    );
  });
});
