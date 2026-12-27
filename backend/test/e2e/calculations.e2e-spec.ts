import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { calculationFixtures } from './fixtures/calculation-payloads';
import { createTestApp, resetDatabase, seedRules } from './utils/test-app';

describe('Calculations E2E Tests', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
    await resetDatabase(app);
    await seedRules(app);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('POST /v1/calculations/preview', () => {
    it('should calculate preview with minimal payload successfully', () => {
      return request(app.getHttpServer())
        .post('/api/v1/calculations/preview')
        .send(calculationFixtures.minimal)
        .expect(200)
        .expect((res) => {
          // Validar estructura básica de respuesta
          expect(res.body.data).toHaveProperty('cargasPorAmbiente');
          expect(res.body.data).toHaveProperty('totales');
          expect(res.body.data).toHaveProperty('propuestaCircuitos');
          expect(res.body.data).toHaveProperty('warnings');
          expect(res.body.data).toHaveProperty('traceId');

          // Validar tipos de datos
          expect(Array.isArray(res.body.data.cargasPorAmbiente)).toBe(true);
          expect(typeof res.body.data.totales.totalConectadaVA).toBe('number');
          expect(typeof res.body.data.totales.demandaEstimadaVA).toBe('number');
          expect(Array.isArray(res.body.data.propuestaCircuitos)).toBe(true);
          expect(Array.isArray(res.body.data.warnings)).toBe(true);
          expect(typeof res.body.data.traceId).toBe('string');

          // Validar values lógicos
          expect(res.body.data.cargasPorAmbiente).toHaveLength(1);
          expect(res.body.data.totales.totalConectadaVA).toBeGreaterThan(0);
          expect(res.body.data.totales.demandaEstimadaVA).toBeGreaterThan(0);
        });
    });

    it('should return 400 for empty surfaces', () => {
      return request(app.getHttpServer())
        .post('/api/v1/calculations/preview')
        .send(calculationFixtures.invalid.emptySuperficies)
        .expect(400)
        .expect((res) => {
          expect(res.body).toHaveProperty('traceId');
          expect(res.body).toHaveProperty('errors');
          expect(Array.isArray(res.body.errors)).toBe(true);
          expect(res.body.errors.length).toBeGreaterThan(0);
        });
    });

    it('should return 400 for negative area', () => {
      return request(app.getHttpServer())
        .post('/api/v1/calculations/preview')
        .send(calculationFixtures.invalid.negativeArea)
        .expect(400)
        .expect((res) => {
          expect(res.body).toHaveProperty('errors');
          expect(res.body.errors.length).toBeGreaterThan(0);
        });
    });

    it('should return 400 for negative watts', () => {
      return request(app.getHttpServer())
        .post('/api/v1/calculations/preview')
        .send(calculationFixtures.invalid.negativeWatts)
        .expect(400)
        .expect((res) => {
          expect(res.body).toHaveProperty('errors');
          expect(res.body.errors.length).toBeGreaterThan(0);
        });
    });

    it('should return 400 for duplicate environments', () => {
      return request(app.getHttpServer())
        .post('/api/v1/calculations/preview')
        .send(calculationFixtures.invalid.duplicateEnvironment)
        .expect(400)
        .expect((res) => {
          expect(res.body).toHaveProperty('errors');
          expect(res.body.errors.length).toBeGreaterThan(0);
        });
    });

    it('should return 400 for consumption in non-existent environment', () => {
      return request(app.getHttpServer())
        .post('/api/v1/calculations/preview')
        .send(calculationFixtures.invalid.consumptionInNonExistentEnvironment)
        .expect(400)
        .expect((res) => {
          expect(res.body).toHaveProperty('errors');
          expect(res.body.errors.length).toBeGreaterThan(0);
        });
    });

    it('should handle factorUso in consumptions correctly', () => {
      const payloadWithFactorUso = {
        ...calculationFixtures.minimal,
        consumptions: [
          { name: 'TV', environment: 'Sala', watts: 120, factorUso: 0.8 },
        ],
      };

      return request(app.getHttpServer())
        .post('/api/v1/calculations/preview')
        .send(payloadWithFactorUso)
        .expect(200)
        .expect((res) => {
          const sala = res.body.data.cargasPorAmbiente.find(
            (c) => c.environment === 'Sala',
          );
          expect(sala.tomasVA).toBe(106.67); // 120 * 0.8 / 0.9 (fp)
        });
    });

    it('should include traceId in response headers', () => {
      return request(app.getHttpServer())
        .post('/api/v1/calculations/preview')
        .send(calculationFixtures.minimal)
        .expect(200)
        .expect((res) => {
          expect(res.headers).toHaveProperty('x-trace-id');
          expect(res.body.data).toHaveProperty('traceId');
          expect(res.headers['x-trace-id']).toBe(res.body.data.traceId);
        });
    });
  });
});
