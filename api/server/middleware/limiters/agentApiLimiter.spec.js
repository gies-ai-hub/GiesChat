const express = require('express');
const request = require('supertest');

jest.mock('@librechat/api', () => ({ limiterCache: jest.fn(() => undefined) }));

process.env.AGENT_API_USER_MAX = '2';
process.env.AGENT_API_KEY_MAX = '3';

const agentApiLimiters = require('./agentApiLimiter');

/** Stands in for agentKeyAuth: `?key=` and `?user=` become the agent key and the student. */
function makeApp() {
  const app = express();
  app.use((req, res, next) => {
    if (req.query.key) {
      req.agentKey = {
        id: req.query.key,
        sharedUser: req.query.shared === '1',
        ...(req.query.app ? { appUser: req.query.app } : {}),
      };
      /** An anyone key's guest is resolved after the limiters, so there is no user yet. */
      if (!req.query.app) {
        req.user = { id: req.query.user };
      }
    }
    next();
  });
  app.use(agentApiLimiters);
  app.get('/', (req, res) => res.json({ ok: true }));
  return app;
}

describe('agent API limiters', () => {
  it('caps each student under a key, with an OpenAI-shaped 429', async () => {
    const app = makeApp();
    await request(app).get('/?key=k1&user=sam').expect(200);
    await request(app).get('/?key=k1&user=sam').expect(200);
    const limited = await request(app).get('/?key=k1&user=sam').expect(429);
    expect(limited.headers['retry-after']).toBe('60');
    expect(limited.body.error.code).toBe('rate_limit_exceeded');
  });

  it('caps the whole key across students', async () => {
    const app = makeApp();
    await request(app).get('/?key=k2&user=a').expect(200);
    await request(app).get('/?key=k2&user=b').expect(200);
    await request(app).get('/?key=k2&user=c').expect(200);
    const limited = await request(app).get('/?key=k2&user=d');
    expect(limited.status).toBe(429);
  });

  it('never limits requests without an agent key', async () => {
    const app = makeApp();
    const statuses = [];
    for (let index = 0; index < 5; index++) {
      statuses.push((await request(app).get('/')).status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200]);
  });

  it("a request the student limiter refuses does not use the key's count", async () => {
    const app = makeApp();
    await request(app).get('/?key=k3&user=a').expect(200);
    await request(app).get('/?key=k3&user=a').expect(200);
    await request(app).get('/?key=k3&user=a').expect(429);
    expect((await request(app).get('/?key=k3&user=b')).status).toBe(200);
  });

  it("counts an anyone key's users by the app's user id, before any account exists", async () => {
    const app = makeApp();
    await request(app).get('/?key=k5&app=a').expect(200);
    await request(app).get('/?key=k5&app=a').expect(200);
    expect((await request(app).get('/?key=k5&app=a')).status).toBe(429);
  });

  it('perStudent skips sharedUser', async () => {
    const app = makeApp();
    await request(app).get('/?key=k4&user=guest&shared=1').expect(200);
    await request(app).get('/?key=k4&user=guest&shared=1').expect(200);
    await request(app).get('/?key=k4&user=guest&shared=1').expect(200);
    expect((await request(app).get('/?key=k4&user=guest&shared=1')).status).toBe(429);
  });
});
