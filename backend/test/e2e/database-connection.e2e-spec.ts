import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  createTestApp,
  registerTestUser,
  resetDatabase,
} from './utils/test-app';

describe('Database Connection E2E Test', () => {
  let app: INestApplication;
  let dataSource: DataSource;

  beforeAll(async () => {
    app = await createTestApp();
    dataSource = app.get<DataSource>(DataSource);
    await resetDatabase(app);
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('should connect to database successfully', async () => {
    expect(dataSource).toBeDefined();
    expect(dataSource.isInitialized).toBe(true);

    // Verificar que podemos hacer una consulta simple
    const result = await dataSource.query('SELECT 1 as test');
    expect(result).toEqual([{ test: 1 }]);
  });

  it('should have users table accessible', async () => {
    const result = await dataSource.query(
      "SELECT table_name FROM information_schema.tables WHERE table_name = 'users'",
    );
    expect(result.length).toBeGreaterThan(0);
  });

  it('should have sessions table accessible', async () => {
    const result = await dataSource.query(
      "SELECT table_name FROM information_schema.tables WHERE table_name = 'sessions'",
    );
    expect(result.length).toBeGreaterThan(0);
  });

  it('should store a registered user', async () => {
    const { email } = await registerTestUser(app);
    const result = await dataSource.query(
      'SELECT COUNT(*) as count FROM users WHERE email = $1',
      [email],
    );
    expect(parseInt(result[0].count)).toBe(1);
  });

  it('should be able to query sessions table', async () => {
    const result = await dataSource.query(
      'SELECT COUNT(*) as count FROM sessions',
    );
    expect(result[0].count).toBeDefined();
  });
});
