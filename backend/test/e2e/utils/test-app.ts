import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../../../src/app.module';
import { configureApp } from '../../../src/config/app.setup';
import { userFixtures } from '../fixtures/project-payloads';

/**
 * La aplicación completa, configurada igual que en main.ts. Los tests entran muchas
 * veces desde la misma dirección, así que los límites solo cuentan si se piden.
 */
export async function createTestApp({
  limits = false,
} = {}): Promise<INestApplication> {
  const builder = Test.createTestingModule({ imports: [AppModule] });
  if (!limits) {
    builder.overrideProvider(ThrottlerStorage).useValue({
      increment: async () => ({
        totalHits: 1,
        timeToExpire: 0,
        isBlocked: false,
        timeToBlockExpire: 0,
      }),
    });
  }
  const moduleFixture = await builder.compile();

  const app = moduleFixture.createNestApplication();
  configureApp(app);
  await app.init();
  return app;
}

/** Vacía todas las tablas de la base de datos de pruebas. */
export async function resetDatabase(app: INestApplication): Promise<void> {
  const dataSource = app.get(DataSource);
  const { database } = dataSource.options;
  if (!String(database).includes('test')) {
    throw new Error(
      `Los tests E2E solo pueden vaciar una base de pruebas, no "${String(database)}"`,
    );
  }
  const tables = dataSource.entityMetadatas
    .filter((entity) => entity.tableType === 'regular')
    .map((entity) => `"${entity.tableName}"`);
  await dataSource.query(
    `TRUNCATE ${[...new Set(tables)].join(', ')} RESTART IDENTITY CASCADE`,
  );
}

/** Registra al usuario de pruebas y devuelve lo que necesita para entrar. */
export async function registerTestUser(
  app: INestApplication,
): Promise<{ email: string; password: string }> {
  const { username, email, password, firstName, lastName } =
    userFixtures.testUser;
  await request(app.getHttpServer())
    .post('/api/auth/register')
    .send({ username, email, password, name: firstName, apellido: lastName })
    .expect(201);
  return { email, password };
}

/** Registers a user and returns the header that identifies them. */
export async function signIn(
  app: INestApplication,
  name = 'uno',
): Promise<{ Authorization: string }> {
  const email = `${name}@e2e.test`;
  const password = 'Password123!';
  await request(app.getHttpServer())
    .post('/api/auth/register')
    .send({ username: `e2e-${name}`, email, password, name, apellido: 'E2E' })
    .expect(201);
  const response = await request(app.getHttpServer())
    .post('/api/auth/login')
    .send({ email, password })
    .expect(200);
  return { Authorization: `Bearer ${response.body.data.access_token}` };
}
