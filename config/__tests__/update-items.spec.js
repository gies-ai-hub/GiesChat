const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { createModels } = require('@librechat/data-schemas');
const { parseArgs, draftUpdate, editionFor, run } = require('../update-items');

let mongod;
let models;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  models = createModels(mongoose);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

describe('update-items', () => {
  it('queues, lists and removes items', async () => {
    const lines = [];
    const log = (line) => lines.push(line);
    await run(
      models,
      parseArgs(['add', '--title', 'Grok 4.7', '--body', 'A new model.', '--commit', '4c95418b2']),
      log,
    );
    await run(models, parseArgs(['add', '--title', 'Testers', '--body', 'x', '--faculty']), log);
    await expect(run(models, parseArgs(['add', '--title', 'No body']), log)).rejects.toThrow(
      /--title and --body/,
    );
    const [first, second] = await models.PendingUpdate.find().sort({ createdAt: 1 }).lean();
    expect(second.faculty).toBe(true);

    lines.length = 0;
    await run(models, parseArgs(['list']), log);
    expect(lines[0]).toBe('2 waiting, oldest first:');
    expect(lines[1]).toContain('Grok 4.7  (4c95418b2)');
    expect(lines[2]).toContain('Testers  (faculty)');

    await run(models, parseArgs(['remove', String(first._id)]), log);
    expect(await models.PendingUpdate.countDocuments()).toBe(1);
  });

  it('lists who an update failed for', async () => {
    const sentAt = new Date('2026-12-20T18:00:00Z');
    await models.UpdateSend.create([
      { updateId: 'u1', email: 'a@illinois.edu', audience: 'faculty', status: 'sent', sentAt },
      {
        updateId: 'u1',
        email: 'b@illinois.edu',
        audience: 'faculty',
        status: 'failed',
        error: '429',
        sentAt,
      },
    ]);
    const lines = [];
    await run(models, parseArgs(['sends', 'u1']), (line) => lines.push(line));
    expect(lines).toEqual([
      'u1: 1 sent, 1 failed',
      '  b@illinois.edu  2026-12-20T18:00:00.000Z  429',
    ]);
  });

  it('drafts an update from the waiting items, with TODOs to fill and their ids to delete', () => {
    const items = [
      { _id: 'a1', title: 'Grok 4.7', body: 'A new model.', faculty: false, commit: '4c95418b2' },
      { _id: 'b2', title: 'Testers', body: 'Try models first.', faculty: true },
      { _id: 'c3', title: 'Icons', body: 'Pick one.', faculty: false, commit: '4518073ae' },
    ];
    const draft = draftUpdate('2027-01-14', items);
    expect(draft).toMatchObject({
      id: '2027-01-14',
      edition: 'January 14, 2027',
      commits: '4c95418b2..4518073ae',
      post: 'blog/2027-01-14.html',
      pendingIds: ['a1', 'b2', 'c3'],
    });
    expect(draft.changes).toEqual([
      { title: 'Grok 4.7', body: 'A new model.' },
      { title: 'Testers', body: 'Try models first.', faculty: true },
      { title: 'Icons', body: 'Pick one.' },
    ]);
    expect(JSON.stringify(draft)).toContain('TODO');
    expect(editionFor('2027-january')).toBe('TODO');
  });

  it('lists members, dashboard users first, with who is new and who has had no update', async () => {
    const lines = [];
    await run(models, parseArgs(['members']), (line) => lines.push(line));
    expect(lines[0]).toContain('mailing list is empty');

    const row = (email, fields) => ({
      user: new mongoose.Types.ObjectId(),
      email,
      syncedAt: new Date(),
      joinedAt: new Date('2026-08-01T12:00:00Z'),
      ...fields,
    });
    await models.MailingMember.create([
      row('rkim@illinois.edu', { joinedAt: new Date() }),
      row('mchen@illinois.edu', {
        dashboard: true,
        lastUpdate: { id: '2026-12-17', at: new Date() },
      }),
    ]);
    lines.length = 0;
    await run(models, parseArgs(['members']), (line) => lines.push(line));
    expect(lines[0]).toContain(
      '2 members (1 on the dashboard), 1 joined in the last 7 days, 1 with no update yet',
    );
    expect(lines[1]).toBe('  mchen@illinois.edu  joined 2026-08-01  dashboard, got 2026-12-17');
    expect(lines[2]).toMatch(/^ {2}rkim@illinois\.edu .*no update yet$/);
  });
});
