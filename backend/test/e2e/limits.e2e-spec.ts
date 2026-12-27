import { INestApplication } from '@nestjs/common';
import { register as metrics } from 'prom-client';
import * as request from 'supertest';
import { createTestApp, resetDatabase } from './utils/test-app';

/** The attempts are spread over more than a second, as a person or a script would do. */
const PAUSE_MS = 250;
const pause = () => new Promise((resolve) => setTimeout(resolve, PAUSE_MS));

describe('Limits of attempts', () => {
  // The metrics are one for the process, and each test creates the application
  afterEach(() => metrics.clear());

  const start = async (env: Record<string, string>) => {
    const before = { ...process.env };
    Object.assign(process.env, env);
    const app = await createTestApp({ limits: true });
    process.env = before;
    await resetDatabase(app);
    return app;
  };
  const signIn = (app: INestApplication, from = '203.0.113.1') =>
    request(app.getHttpServer())
      .post('/api/auth/login')
      .set('X-Forwarded-For', from)
      .send({ email: 'nadie@e2e.test', password: 'Equivocada1!' });

  it('blocks the sixth sign-in in five minutes, only for who tried', async () => {
    const app = await start({ TRUST_PROXY: 'loopback' });
    try {
      for (let i = 0; i < 5; i++) {
        await signIn(app).expect(401);
        await pause();
      }
      const { body, headers } = await signIn(app).expect(429);
      expect(body.message).toBe(
        'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.',
      );
      expect(Number(headers['retry-after'])).toBeGreaterThan(240);
      // Somebody else behind the same proxy
      await signIn(app, '203.0.113.2').expect(401);
    } finally {
      await app.close();
    }
  });

  it('does not believe the address a client declares without a proxy', async () => {
    const app = await start({ TRUST_PROXY: '' });
    try {
      for (let i = 0; i < 5; i++) await signIn(app, `203.0.113.${i}`);
      await signIn(app, '203.0.113.99').expect(429);
    } finally {
      await app.close();
    }
  });

  it('blocks the fourth account in five minutes', async () => {
    const app = await start({});
    const register = () =>
      request(app.getHttpServer()).post('/api/auth/register').send({});
    try {
      for (let i = 0; i < 3; i++) {
        await register().expect(400);
        await pause();
      }
      await register().expect(429);
    } finally {
      await app.close();
    }
  });

  it('limits every other route by RATE_LIMIT_LIMIT per RATE_LIMIT_TTL seconds', async () => {
    const app = await start({ RATE_LIMIT_LIMIT: '4', RATE_LIMIT_TTL: '30' });
    const ask = () =>
      request(app.getHttpServer()).get('/api/v1/dwelling/rules');
    try {
      for (let i = 0; i < 4; i++) {
        await ask().expect(401);
        await pause();
      }
      await ask().expect(429);
    } finally {
      await app.close();
    }
  });
});
