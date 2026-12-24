import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import {
  createTestApp,
  registerTestUser,
  resetDatabase,
} from './utils/test-app';
import { DataSource } from 'typeorm';
import { Session } from '../../src/modules/auth/entities/session.entity';

describe('Refresh Tokens E2E Tests (Story 2)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let credentials: { email: string; password: string };

  beforeAll(async () => {
    app = await createTestApp();
    dataSource = app.get<DataSource>(DataSource);
    await resetDatabase(app);
    credentials = await registerTestUser(app);
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  beforeEach(async () => {
    // Limpiar sessions antes de cada test
    await dataSource.query('DELETE FROM sessions');
  });

  describe('Configuración básica', () => {
    it('debe tener NODE_ENV configurado como test', () => {
      expect(process.env.NODE_ENV).toBe('test');
    });

    it('debe tener todas las variables de entorno necesarias', () => {
      const requiredVars = [
        'DATABASE_HOST',
        'DATABASE_PORT',
        'DATABASE_USERNAME',
        'DATABASE_PASSWORD',
        'DATABASE_NAME',
        'JWT_SECRET',
        'JWT_EXPIRES_IN',
        'REFRESH_TTL',
        'REFRESH_ROTATE',
        'REFRESH_SALT',
      ];

      requiredVars.forEach((varName) => {
        expect(process.env[varName]).toBeDefined();
      });
    });

    it('debe tener la aplicación definida', () => {
      expect(app).toBeDefined();
    });
  });

  describe('T1: Login entrega access+refresh', () => {
    it('debe devolver 200 con access y refresh opaco', async () => {
      try {
        const response = await request(app.getHttpServer())
          .post('/api/auth/login')
          .send(credentials);

        expect(response.status).toBe(200);
        expect(response.body.data).toHaveProperty('access_token');
        expect(response.body.data).toHaveProperty('refresh_token');
        expect(response.body.data).toHaveProperty('user');
        expect(response.body.data.access_token).toBeDefined();
        expect(response.body.data.refresh_token).toBeDefined();
        expect(response.body.data.user.email).toBe(credentials.email);
      } catch (error) {
        console.log('❌ Error en test T1:', error.message);
        throw error;
      }
    });
  });

  describe('T2: Refresh válido', () => {
    it('debe devolver 200 con nuevo par; sesión anterior rotada', async () => {
      try {
        // Login inicial
        const loginResponse = await request(app.getHttpServer())
          .post('/api/auth/login')
          .send(credentials);

        expect(loginResponse.status).toBe(200);
        const { refresh_token: originalRefresh } = loginResponse.body.data;

        // Refresh válido
        const refreshResponse = await request(app.getHttpServer())
          .post('/api/auth/refresh')
          .send({
            refreshToken: originalRefresh,
          })
          .expect(200);

        expect(refreshResponse.body.data).toHaveProperty('access_token');
        expect(refreshResponse.body.data).toHaveProperty('refresh_token');
        expect(refreshResponse.body.data.access_token).not.toBe(
          loginResponse.body.data.access_token,
        );
        expect(refreshResponse.body.data.refresh_token).not.toBe(
          originalRefresh,
        );
      } catch (error) {
        console.log('❌ Error en test T2:', error.message);
        throw error;
      }
    });
  });

  describe('T3: Reutilizar refresh anterior', () => {
    it('debe devolver 401 Unauthorized al usar refresh viejo', async () => {
      try {
        // Login inicial
        const loginResponse = await request(app.getHttpServer())
          .post('/api/auth/login')
          .send(credentials);

        const { refresh_token: originalRefresh } = loginResponse.body.data;

        // Primer refresh (válido)
        await request(app.getHttpServer()).post('/api/auth/refresh').send({
          refreshToken: originalRefresh,
        });

        // Intentar usar el refresh anterior (debe fallar)
        await request(app.getHttpServer())
          .post('/api/auth/refresh')
          .send({
            refreshToken: originalRefresh,
          })
          .expect(401);
      } catch (error) {
        console.log('❌ Error en test T3:', error.message);
        throw error;
      }
    });
  });

  describe('T4: Logout invalida sesión', () => {
    it('debe devolver 204 logout; 401 en refresh', async () => {
      try {
        // Login inicial
        const loginResponse = await request(app.getHttpServer())
          .post('/api/auth/login')
          .send(credentials);

        const { refresh_token } = loginResponse.body.data;

        // Logout
        await request(app.getHttpServer())
          .post('/api/auth/logout')
          .send({
            refreshToken: refresh_token,
          })
          .expect(204);

        // Intentar refresh después del logout (debe fallar)
        await request(app.getHttpServer())
          .post('/api/auth/refresh')
          .send({
            refreshToken: refresh_token,
          })
          .expect(401);
      } catch (error) {
        console.log('❌ Error en test T4:', error.message);
        throw error;
      }
    });
  });

  describe('T5: Refresh expirado', () => {
    it('debe devolver 401 Unauthorized', async () => {
      try {
        // Login inicial
        const loginResponse = await request(app.getHttpServer())
          .post('/api/auth/login')
          .send(credentials);

        const { refresh_token } = loginResponse.body.data;

        // Forzar expiración de la sesión
        await dataSource
          .createQueryBuilder()
          .update(Session)
          .set({ expiresAt: new Date(Date.now() - 60 * 60 * 1000) })
          .execute();

        // Intentar refresh con sesión expirada (debe fallar)
        await request(app.getHttpServer())
          .post('/api/auth/refresh')
          .send({
            refreshToken: refresh_token,
          })
          .expect(401);
      } catch (error) {
        console.log('❌ Error en test T5:', error.message);
        throw error;
      }
    });
  });

  describe('T6: Refresh con sessionId inexistente', () => {
    it('debe devolver 401 Unauthorized', async () => {
      try {
        // Crear un refresh token con sessionId inexistente
        const fakeRefreshToken = Buffer.from(
          'fake-session-id.random-data',
        ).toString('base64url');

        await request(app.getHttpServer())
          .post('/api/auth/refresh')
          .send({
            refreshToken: fakeRefreshToken,
          })
          .expect(401);
      } catch (error) {
        console.log('❌ Error en test T6:', error.message);
        throw error;
      }
    });
  });

  describe('T7: Uso concurrente del mismo refresh', () => {
    it('solo uno debe devolver 200; otro 401', async () => {
      try {
        // Login inicial
        const loginResponse = await request(app.getHttpServer())
          .post('/api/auth/login')
          .send(credentials);

        const { refresh_token } = loginResponse.body.data;

        // Hacer dos requests concurrentes
        const [response1, response2] = await Promise.allSettled([
          request(app.getHttpServer())
            .post('/api/auth/refresh')
            .send({ refreshToken: refresh_token }),
          request(app.getHttpServer())
            .post('/api/auth/refresh')
            .send({ refreshToken: refresh_token }),
        ]);

        // Verificar que uno fue exitoso y otro falló
        const successCount = [response1, response2].filter(
          (result) =>
            result.status === 'fulfilled' && result.value.status === 200,
        ).length;

        const failureCount = [response1, response2].filter(
          (result) =>
            result.status === 'fulfilled' && result.value.status === 401,
        ).length;

        expect(successCount).toBe(1);
        expect(failureCount).toBe(1);
      } catch (error) {
        console.log('❌ Error en test T7:', error.message);
        throw error;
      }
    });
  });

  describe('Gestión de sessions', () => {
    it('debe permitir obtener sessions activas del user', async () => {
      try {
        // Login inicial
        const loginResponse = await request(app.getHttpServer())
          .post('/api/auth/login')
          .send(credentials);

        const { access_token } = loginResponse.body.data;

        // Obtener sessions del user
        const sessionsResponse = await request(app.getHttpServer())
          .get('/api/auth/sessions')
          .set('Authorization', `Bearer ${access_token}`)
          .expect(200);

        expect(Array.isArray(sessionsResponse.body.data)).toBe(true);
        expect(sessionsResponse.body.data.length).toBeGreaterThan(0);
        expect(sessionsResponse.body.data[0]).toHaveProperty('id');
        expect(sessionsResponse.body.data[0]).toHaveProperty('userAgent');
        expect(sessionsResponse.body.data[0]).toHaveProperty('ip');
        expect(sessionsResponse.body.data[0]).toHaveProperty('status');
      } catch (error) {
        console.log('❌ Error en test de gestión de sessions:', error.message);
        throw error;
      }
    });

    it('debe permitir revocar una sesión específica', async () => {
      try {
        // Login inicial
        const loginResponse = await request(app.getHttpServer())
          .post('/api/auth/login')
          .send(credentials);

        const { access_token } = loginResponse.body.data;

        // Obtener sessions
        const sessionsResponse = await request(app.getHttpServer())
          .get('/api/auth/sessions')
          .set('Authorization', `Bearer ${access_token}`);

        const sessionId = sessionsResponse.body.data[0].id;

        // Revocar sesión específica
        await request(app.getHttpServer())
          .delete(`/api/auth/sessions/${sessionId}`)
          .set('Authorization', `Bearer ${access_token}`)
          .expect(204);
      } catch (error) {
        console.log('❌ Error en test de revocación de sesión:', error.message);
        throw error;
      }
    });
  });
});
