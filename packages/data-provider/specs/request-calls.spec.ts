/**
 * @jest-environment @happy-dom/jest-environment
 */
import axios from 'axios';
import type { InternalAxiosRequestConfig } from 'axios';
import type { TApiCall } from '../src/types/issues';

const mockAdapter = jest.fn();
let originalAdapter: typeof axios.defaults.adapter;
let request: typeof import('../src/request').default;
let onApiCall: typeof import('../src/request').onApiCall;

const answer = (status: number, data: unknown = { ok: true }) =>
  mockAdapter.mockImplementationOnce((config: InternalAxiosRequestConfig) =>
    status < 400
      ? Promise.resolve({ data, status, statusText: 'OK', headers: {}, config })
      : Promise.reject({ response: { status }, config }),
  );

beforeAll(async () => {
  originalAdapter = axios.defaults.adapter;
  axios.defaults.adapter = mockAdapter;
  const mod = await import('../src/request');
  request = mod.default;
  onApiCall = mod.onApiCall;
});

afterAll(() => {
  axios.defaults.adapter = originalAdapter;
});

beforeEach(() => {
  mockAdapter.mockReset();
});

describe('onApiCall', () => {
  it('reports method, path, status and duration', async () => {
    const calls: TApiCall[] = [];
    const stop = onApiCall((call) => calls.push(call));
    answer(200);

    await request.get('/api/agents/a1');
    stop();

    expect(calls).toEqual([
      { method: 'GET', path: '/api/agents/a1', status: 200, ms: expect.any(Number) },
    ]);
    expect(calls[0].ms).toBeGreaterThanOrEqual(0);
  });

  it('reports failures with their status, and 0 with no response', async () => {
    const calls: TApiCall[] = [];
    const stop = onApiCall((call) => calls.push(call));
    answer(500);
    mockAdapter.mockImplementationOnce((config: InternalAxiosRequestConfig) =>
      Promise.reject({ config }),
    );

    await expect(request.patch('/api/agents/a1', {})).rejects.toMatchObject({
      response: { status: 500 },
    });
    await expect(request.get('/api/agents/a2')).rejects.toBeDefined();
    stop();

    expect(calls.map(({ method, path, status }) => ({ method, path, status }))).toEqual([
      { method: 'PATCH', path: '/api/agents/a1', status: 500 },
      { method: 'GET', path: '/api/agents/a2', status: 0 },
    ]);
  });

  it('drops the query and the origin', async () => {
    const calls: TApiCall[] = [];
    const stop = onApiCall((call) => calls.push(call));
    answer(200);
    answer(200);

    await request.get('/api/files/download/u/f?token=abc');
    await request.get('https://gieschat.azurewebsites.net/api/x?y=1');
    stop();

    expect(calls.map((call) => call.path)).toEqual(['/api/files/download/u/f', '/api/x']);
  });

  it('a throwing listener never breaks the request', async () => {
    const stop = onApiCall(() => {
      throw new Error('listener broke');
    });
    answer(200, { agent: 'a1' });

    await expect(request.get('/api/agents/a1')).resolves.toEqual({ agent: 'a1' });
    stop();
  });

  it('unsubscribe stops the calls', async () => {
    const calls: TApiCall[] = [];
    const stop = onApiCall((call) => calls.push(call));
    stop();
    answer(200);

    await request.get('/api/agents/a1');

    expect(calls).toEqual([]);
  });
});
