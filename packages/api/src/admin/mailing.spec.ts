import { refreshMailingList } from './mailing';

const now = new Date('2026-12-23T12:00:00Z');
const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

describe('refreshMailingList', () => {
  it.each([
    ['never updated', null, true],
    ['updated 6 days ago', daysAgo(6), false],
    ['updated 7 days ago', daysAgo(7), true],
  ])('%s', async (_label, syncedAt, expected) => {
    const syncMailingList = jest.fn(async () => ({ added: 1, total: 2 }));
    const deps = { getMailingSyncedAt: async () => syncedAt, syncMailingList };
    expect(await refreshMailingList(deps, now)).toBe(expected);
    expect(syncMailingList).toHaveBeenCalledTimes(expected ? 1 : 0);
  });
});
