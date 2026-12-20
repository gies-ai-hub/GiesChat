import { parseSteps } from './steps';

const at = '2026-12-20T09:00:00.000Z';
const page = { at, kind: 'page', path: '/admin' };
const click = { at, kind: 'click', role: 'button', name: 'Edit agent' };
const api = { at, kind: 'api', method: 'PATCH', path: '/api/agents/a1', status: 500, ms: 2140 };
const error = { at, kind: 'error', message: 'Request failed with status code 500' };

describe('parseSteps', () => {
  it('keeps valid steps of all four kinds', () => {
    expect(parseSteps([page, click, api, error])).toEqual([page, click, api, error]);
  });

  it('returns undefined for a non-array or an empty result', () => {
    expect(parseSteps(undefined)).toBeUndefined();
    expect(parseSteps('x')).toBeUndefined();
    expect(parseSteps({})).toBeUndefined();
    expect(parseSteps([{ kind: 'nope', at }])).toBeUndefined();
  });

  it('keeps only the last 50', () => {
    const many = Array.from({ length: 10000 }, (_, i) => ({ at, kind: 'page', path: '/p' + i }));
    const steps = parseSteps(many);
    expect(steps).toHaveLength(50);
    expect(steps?.[0]).toEqual({ at, kind: 'page', path: '/p9950' });
  });

  it('drops unknown fields and malformed entries', () => {
    expect(parseSteps([{ ...click, name: 'Save', value: 'secret' }])).toEqual([
      { at, kind: 'click', role: 'button', name: 'Save' },
    ]);
    expect(
      parseSteps([
        { ...page, at: 'not a date' },
        { ...api, status: 'x' },
        { ...api, status: 700 },
        { ...api, ms: -1 },
        { ...api, method: 'get; rm' },
        { ...click, name: '   ' },
        null,
        'page',
      ]),
    ).toBeUndefined();
  });

  it('caps strings', () => {
    const long = 'x'.repeat(1000000);
    const [c, e, p, r] = parseSteps([
      { ...click, name: long },
      { ...error, message: long },
      { ...page, path: long },
      { ...click, role: long },
    ]) as Array<Record<string, string>>;
    expect(c.name).toHaveLength(80);
    expect(e.message).toHaveLength(200);
    expect(p.path).toHaveLength(300);
    expect(r.role).toHaveLength(20);
  });

  it('strips the query from api and page paths', () => {
    expect(
      parseSteps([
        { ...api, path: '/api/x?token=abc' },
        { ...page, path: '/reset?token=abc&email=a@b.c' },
        { ...page, path: '/agents#q=secret' },
      ]),
    ).toEqual([
      { ...api, path: '/api/x' },
      { ...page, path: '/reset' },
      { ...page, path: '/agents' },
    ]);
  });

  it('normalizes at', () => {
    expect(parseSteps([{ ...page, at: '2026-12-20T10:00:00+01:00' }])).toEqual([
      { ...page, at: '2026-12-20T09:00:00.000Z' },
    ]);
  });
});
