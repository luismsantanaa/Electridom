import { DataSource } from 'typeorm';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { AppModule } from '../../src/app.module';

describe('Health Matrix E2E Tests (Story3_TestMatrix.csv)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();

    // Configurar prefijo global para tests
    app.setGlobalPrefix('api');

    await app.init();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('is healthy while the database answers', async () => {
    const { body } = await request(app.getHttpServer())
      .get('/api/health')
      .expect(200);
    expect(body.success).toBe(true);
    expect(body.data).toMatchObject({
      status: 'ok',
      info: { database: { status: 'up' } },
      error: {},
    });
  });

  it('answers 503 when the database does not', async () => {
    const query = jest
      .spyOn(app.get(DataSource), 'query')
      .mockRejectedValue(new Error('ECONNREFUSED'));
    await request(app.getHttpServer()).get('/api/health').expect(503);
    query.mockRestore();
  });
});
