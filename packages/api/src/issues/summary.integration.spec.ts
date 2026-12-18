import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createModels } from '@librechat/data-schemas';
import { getReportSummary } from './summary';

jest.mock('@librechat/data-schemas', () => ({
  ...jest.requireActual('@librechat/data-schemas'),
  logger: { error: jest.fn(), warn: jest.fn(), debug: jest.fn(), info: jest.fn() },
}));

const CHROME_WIN =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const convoLeak = '223e4567-e89b-12d3-a456-426614174000';
const convoId = '123e4567-e89b-12d3-a456-426614174000';

let mongoServer: MongoMemoryServer;
const ask = jest.fn();
const deps = { resolveModel: async () => ({ baseURL: 'u', apiKey: 'k', model: 'm' }), ask };
let guestId: string;
let studentId: string;
let instrId: string;

const addReport = async (reportId: string, userId: string, extra: Record<string, unknown> = {}) => {
  const { IssueReport } = createModels(mongoose);
  await IssueReport.create({
    reportId,
    userId,
    description: 'Replies take 30 seconds',
    occurredAt: new Date(),
    diagnosis: 'slow',
    confidence: 'low',
    userAgent: CHROME_WIN,
    ...extra,
  });
};

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  const { User, Message, Agent } = createModels(mongoose);
  const guest = await User.create({
    name: 'Guest',
    provider: 'guest',
    role: 'USER',
    email: 'guest1@illinois.edu',
  });
  const student = await User.create({
    name: 'Jane Doe',
    provider: 'openid',
    role: 'USER',
    email: 'JDoe2@illinois.edu',
  });
  const instr = await User.create({
    name: 'Prof',
    provider: 'openid',
    role: 'USER',
    email: 'prof@illinois.edu',
  });
  guestId = String(guest._id);
  studentId = String(student._id);
  instrId = String(instr._id);
  const base = Date.now();
  for (let i = 1; i <= 12; i++) {
    await Message.create({
      messageId: `m${i}`,
      conversationId: convoId,
      user: studentId,
      isCreatedByUser: i % 2 === 1,
      sender: i % 2 === 1 ? 'User' : 'Assistant',
      createdAt: new Date(base + i * 1000),
      ...(i % 2 === 1
        ? { text: `message ${i}` }
        : { text: '', content: [{ type: 'text', text: `message ${i}` }] }),
    });
  }
  await Agent.create({
    id: 'agent_x',
    name: 'Dash',
    provider: 'openai',
    model: 'gpt',
    author: new Types.ObjectId(),
    createdVia: 'dashboard',
    coOwners: [instr._id],
  });
  await addReport('ISS-GUEST00001', guestId);
  await addReport('ISS-STUDENT001', studentId, { route: `/c/${convoId}` });
  await addReport('ISS-INSTR00001', instrId);
  await Message.create({
    messageId: 'leak1',
    conversationId: convoLeak,
    user: studentId,
    isCreatedByUser: true,
    sender: 'User',
    text: 'I am Jane Doe, JDoe2@illinois.edu, and this is online only',
  });
  await addReport('ISS-LEAK0000001', studentId, {
    route: `/c/${convoLeak}`,
    evidence: [{ timestamp: 't', level: 'error', message: 'failed for jdoe2 Jane' }],
  });
  const lin = await User.create({
    name: 'Guest Gina',
    provider: 'guest',
    role: 'USER',
    email: 'g@illinois.edu',
  });
  await addReport('ISS-GUESTNAME01', String(lin._id), { description: 'Gina could not log in' });
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  ask.mockReset().mockResolvedValue({ summary: 'Tried the bug button on a new chat.' });
  await createModels(mongoose).IssueReport.updateMany({}, { $unset: { summary: 1 } });
});

test('unknown report returns null', async () => {
  expect(await getReportSummary('ISS-NOPE000000', deps)).toBeNull();
});

test('guest report without a conversation: summary stored once, model called once', async () => {
  const r1 = await getReportSummary('ISS-GUEST00001', deps);
  const r2 = await getReportSummary('ISS-GUEST00001', deps);
  expect(r1).toMatchObject({
    summary: 'Tried the bug button on a new chat.',
    filedBy: { kind: 'guest', browser: 'Chrome on Windows' },
  });
  expect(r2!.summary).toBe(r1!.summary);
  expect(ask).toHaveBeenCalledTimes(1);
});

test('student report: prompt has the description and last 10 messages, oldest first, no identity', async () => {
  await getReportSummary('ISS-STUDENT001', deps);
  const user = ask.mock.calls[0][2] as string;
  expect(user).toContain('Replies take 30 seconds');
  expect(user).toContain('Assistant: message 12');
  expect(user).toContain('User: message 11');
  expect(user).not.toContain('message 2\n');
  expect(user).not.toMatch(/message 2$/);
  expect(user.indexOf('message 3')).toBeLessThan(user.indexOf('message 12'));
  expect(user).not.toMatch(/jdoe2|Jane/i);
});

test('netid and email in the model output are scrubbed before storing', async () => {
  ask.mockResolvedValueOnce({ summary: 'jdoe2 (JDoe2@illinois.edu) saw slow replies.' });
  const r = await getReportSummary('ISS-STUDENT001', deps);
  expect(r!.summary).not.toMatch(/jdoe2/i);
  expect(r!.summary).toContain('the user');
  const stored = await createModels(mongoose)
    .IssueReport.findOne({ reportId: 'ISS-STUDENT001' })
    .lean();
  expect(stored!.summary).toBe(r!.summary);
});

test('instructor: co-owns a dashboard agent', async () => {
  expect((await getReportSummary('ISS-INSTR00001', deps))!.filedBy.kind).toBe('instructor');
});

test('model failure: summary null, nothing stored, next call asks again', async () => {
  ask.mockRejectedValueOnce(new Error('500'));
  expect((await getReportSummary('ISS-GUEST00001', deps))!.summary).toBeNull();
  await getReportSummary('ISS-GUEST00001', deps);
  expect(ask).toHaveBeenCalledTimes(2);
});

test('model slower than timeoutMs returns null', async () => {
  ask.mockImplementationOnce(
    () => new Promise((r) => setTimeout(() => r({ summary: 'late' }), 200)),
  );
  expect(
    (await getReportSummary('ISS-GUEST00001', { ...deps, timeoutMs: 50 }))!.summary,
  ).toBeNull();
});

test('no model configured returns null', async () => {
  expect(
    (await getReportSummary('ISS-GUEST00001', { ...deps, resolveModel: async () => null }))!
      .summary,
  ).toBeNull();
});

test('identity in evidence, messages and description never reaches the model', async () => {
  await getReportSummary('ISS-LEAK0000001', deps);
  const prompt = ask.mock.calls[0][2] as string;
  expect(prompt).not.toMatch(/jdoe2|Jane|Doe/i);
  expect(prompt).toContain('the user');
  expect(prompt).toContain('online only');
});

test('a guest name is not scrubbed', async () => {
  await getReportSummary('ISS-GUESTNAME01', deps);
  expect(ask.mock.calls[0][2]).toContain('Gina could not log in');
});

test('a short netid only matches whole words, so "online" survives', async () => {
  const { User } = createModels(mongoose);
  const lin = await User.create({
    name: 'X',
    provider: 'openid',
    role: 'USER',
    email: 'lin@illinois.edu',
  });
  await addReport('ISS-LIN00000001', String(lin._id), {
    description: 'lin was online but lin saw an error',
  });
  await getReportSummary('ISS-LIN00000001', deps);
  const prompt = ask.mock.calls[0][2] as string;
  expect(prompt).toContain('the user was online but the user saw an error');
});

test.each([
  ['José Núñez', 'Ask José about it, Núñez knows', /José|Núñez/],
  ['Doe, Jane', 'Doe, Jane and Mary-Jane said hi', /Doe|Jane/],
])(
  'name "%s" is scrubbed from the prompt, including non-ASCII and comma forms',
  async (name, description, leak) => {
    const { User } = createModels(mongoose);
    const id = name.replace(/\W/g, '') + 'ISS';
    const u = await User.create({
      name,
      provider: 'openid',
      role: 'USER',
      email: `${id}@gmail.com`,
    });
    await addReport(`ISS-${id}`, String(u._id), { description });
    await getReportSummary(`ISS-${id}`, deps);
    const prompt = ask.mock.calls[0][2] as string;
    expect(prompt).not.toMatch(leak);
    expect(prompt).toContain('the user');
  },
);

test('a 5000-character message reaches the model at most 500 characters long', async () => {
  const { User, Message } = createModels(mongoose);
  const u = await User.create({
    name: 'Long Talker',
    provider: 'openid',
    role: 'USER',
    email: 'longtalker@gmail.com',
  });
  const cid = '323e4567-e89b-12d3-a456-426614174000';
  await Message.create({
    messageId: 'long1',
    conversationId: cid,
    user: String(u._id),
    isCreatedByUser: true,
    sender: 'User',
    text: 'x'.repeat(5000),
  });
  await addReport('ISS-LONGMSG0001', String(u._id), { route: `/c/${cid}` });
  await getReportSummary('ISS-LONGMSG0001', deps);
  const line = (ask.mock.calls[0][2] as string).split('\n').find((l) => l.startsWith('User: x'));
  expect(line!.length).toBeLessThanOrEqual('User: '.length + 500);
  expect(line).toContain('x'.repeat(100));
});

test('a one-word name is case-sensitive: "Will" is scrubbed, "will" survives', async () => {
  const { User } = createModels(mongoose);
  const u = await User.create({
    name: 'Will',
    provider: 'openid',
    role: 'USER',
    email: 'willuser@gmail.com',
  });
  await addReport('ISS-WILL0000001', String(u._id), { description: 'Will says it will not load' });
  await getReportSummary('ISS-WILL0000001', deps);
  expect(ask.mock.calls[0][2] as string).toContain('the user says it will not load');
});
