const express = require('express');
const request = require('supertest');

jest.mock(
  '@librechat/api',
  () => ({ getReportSummary: jest.fn(), topicsModelFromConfig: jest.fn() }),
  { virtual: true },
);
jest.mock('~/server/services/Config', () => ({ getAppConfig: jest.fn() }));
jest.mock('@librechat/data-schemas', () => ({ logger: { error: jest.fn() } }), { virtual: true });

const { getReportSummary } = require('@librechat/api');
const { logger } = require('@librechat/data-schemas');
const issueSummary = require('../issueSummary');

const URL = '/api/issues/reports/ISS-ABCDEFGHIJ/summary';
const summary = {
  reportId: 'ISS-ABCDEFGHIJ',
  summary: 'The user could not upload a file.',
  filedBy: { kind: 'student', netid: 'abc1', browser: 'Chrome on macOS' },
  createdAt: '2026-12-01T00:00:00.000Z',
};

describe('GET /api/issues/reports/:reportId/summary', () => {
  let app;
  beforeAll(() => {
    app = express();
    // A JWT-style guard on the parent path, like the real /api/issues router, mounted after.
    app.use('/api/issues/reports', issueSummary);
    app.use('/api/issues', (req, res) => res.status(401).json({ error: 'login' }));
  });
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.REX_REPORT_KEY = 'secret-key';
  });
  afterAll(() => {
    delete process.env.REX_REPORT_KEY;
  });

  it('404 when REX_REPORT_KEY is unset', async () => {
    delete process.env.REX_REPORT_KEY;
    await request(app).get(URL).set('x-rex-key', 'secret-key').expect(404);
    process.env.REX_REPORT_KEY = '';
    await request(app).get(URL).set('x-rex-key', '').expect(404);
    expect(getReportSummary).not.toHaveBeenCalled();
  });

  it('401 without or with a wrong x-rex-key', async () => {
    const missing = await request(app).get(URL);
    const wrong = await request(app).get(URL).set('x-rex-key', 'nope');
    expect(missing.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(wrong.body).toEqual({ error: 'unauthorized' });
    expect(getReportSummary).not.toHaveBeenCalled();
  });

  it('404 for an id that is not ISS- plus 10 of [A-Z0-9_-]', async () => {
    for (const id of ['ISS-SHORT', 'ISS-ABCDEFGHIJK', 'iss-ABCDEFGHIJ', 'ISS-ABCDEFGH.J']) {
      await request(app)
        .get(`/api/issues/reports/${id}/summary`)
        .set('x-rex-key', 'secret-key')
        .expect(404);
    }
    expect(getReportSummary).not.toHaveBeenCalled();
  });

  it('404 when the report does not exist', async () => {
    getReportSummary.mockResolvedValue(null);
    await request(app).get(URL).set('x-rex-key', 'secret-key').expect(404);
  });

  it('200 with the summary for the right key, no login, and no-store', async () => {
    getReportSummary.mockResolvedValue(summary);
    const res = await request(app).get(URL).set('x-rex-key', 'secret-key');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(summary);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(getReportSummary).toHaveBeenCalledWith(
      'ISS-ABCDEFGHIJ',
      expect.objectContaining({ resolveModel: expect.any(Function) }),
    );
  });

  it('does not require a GiesChat login', async () => {
    getReportSummary.mockResolvedValue(summary);
    const res = await request(app).get(URL).set('x-rex-key', 'secret-key');
    expect(res.status).toBe(200);
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('500 and logs only the message when getReportSummary throws', async () => {
    getReportSummary.mockRejectedValue(new Error('boom'));
    const res = await request(app).get(URL).set('x-rex-key', 'secret-key');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'internal' });
    expect(logger.error).toHaveBeenCalledWith('[issueSummary] boom');
  });
});
