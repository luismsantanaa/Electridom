import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { createTestApp } from './e2e/utils/test-app';

describe('AppController (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(() => app.close());

  it('/ (GET) needs a session, like everything else', () =>
    request(app.getHttpServer()).get('/api').expect(401));
});
