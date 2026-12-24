import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import {
  createTestApp,
  resetDatabase,
  seedReferenceData,
} from './utils/test-app';

describe('API Contract Tests (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
    await resetDatabase(app);
    await seedReferenceData(app);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('CORS Configuration', () => {
    it('should allow CORS preflight requests', () => {
      return request(app.getHttpServer())
        .options('/api/calc/rooms/preview')
        .set('Origin', 'http://localhost:4200')
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'Content-Type')
        .expect(204)
        .expect('Access-Control-Allow-Origin', 'http://localhost:4200')
        .expect('Access-Control-Allow-Methods', /POST/)
        .expect('Access-Control-Allow-Headers', /Content-Type/);
    });

    it('should include required CORS headers in responses', () => {
      return request(app.getHttpServer())
        .post('/api/calc/rooms/preview')
        .set('Origin', 'http://localhost:4200')
        .send({
          surfaces: [{ name: 'Sala', area_m2: 20 }],
          consumptions: [{ name: 'TV', environment: 'Sala', power_w: 100 }],
        })
        .expect(200)
        .expect('Access-Control-Allow-Origin', 'http://localhost:4200')
        .expect('Access-Control-Allow-Credentials', 'true');
    });
  });

  describe('API Endpoints Contract', () => {
    // Mismos cuerpos que envía frontend/src/shared/api/calc.api.ts
    const cases = [
      {
        path: '/api/calc/rooms/preview',
        payload: {
          system: { voltage: 120, phases: 1, frequency: 60 },
          surfaces: [
            { name: 'Sala', area_m2: 18.5 },
            { name: 'Cocina', area_m2: 12.0 },
          ],
          consumptions: [
            {
              name: 'Refrigerador',
              environment: 'Cocina',
              power_w: 350,
              fp: 0.85,
              type: 'electrodomestico',
            },
          ],
        },
        expected: [
          'environments',
          'totales.carga_total_va',
          'totales.corriente_total_a',
        ],
      },
      {
        path: '/api/calc/demand/preview',
        payload: {
          cargas_por_categoria: [
            { category: 'lighting_general', carga_va: 1453.5 },
          ],
          totales: { carga_total_va: 1453.5, voltage_v: 120, phases: 1 },
        },
        expected: [
          'cargas_diversificadas',
          'totales_diversificados.carga_total_diversificada_va',
          'totales_diversificados.factor_diversificacion_efectivo',
        ],
      },
      {
        path: '/api/calc/circuits/preview',
        payload: {
          cargas_diversificadas: [
            { category: 'lighting_general', carga_diversificada_va: 1453.5 },
          ],
          system: { voltage_v: 120, phases: 1, system_type: 1 },
        },
        expected: ['circuitos_ramales'],
      },
      {
        path: '/api/calc/feeder/preview',
        payload: {
          circuitos_ramales: [
            {
              id_circuito: 'CIRC-001',
              name: 'Iluminación',
              corriente_total_a: 8.5,
              carga_total_va: 1020,
              length_m: 15,
            },
          ],
          system: {
            voltage_v: 120,
            phases: 1,
            corriente_total_a: 8.5,
            carga_total_va: 1020,
          },
          parameters: { longitud_alimentador_m: 20, material_conductor: 'Cu' },
        },
        expected: [
          'circuitos_analisis',
          'feeder.section_mm2',
          'feeder.caida_tension_alimentador_pct',
        ],
      },
      {
        path: '/api/calc/grounding/preview',
        payload: {
          system: {
            voltage_v: 120,
            phases: 1,
            corriente_total_a: 61.8,
            carga_total_va: 7416,
          },
          feeder: {
            current_a: 61.8,
            section_mm2: 25,
            material: 'Cu',
            length_m: 20,
          },
          parameters: {
            main_breaker_amp: 100,
            tipo_instalacion: 'residencial',
            tipo_sistema_tierra: 'TN-S',
          },
        },
        expected: [
          'conductor_tierra.section_mm2',
          'conductor_proteccion.section_mm2',
          'sistema_tierra.numero_electrodos',
        ],
      },
    ];

    it.each(cases)(
      'POST $path should accept the frontend payload',
      async ({ path, payload, expected }) => {
        const res = await request(app.getHttpServer())
          .post(path)
          .send(payload)
          .expect(200);

        expect(res.body.success).toBe(true);
        expected.forEach((property) =>
          expect(res.body.data).toHaveProperty(property),
        );
      },
    );

    it.each(cases)('POST $path should reject an empty payload', ({ path }) =>
      request(app.getHttpServer()).post(path).send({}).expect(400),
    );

    it('POST /api/calc/report should return both files as base64', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/calc/report')
        .send({ installationType: 'residencial' })
        .expect(200);

      const { pdfBase64, excelBase64 } = res.body.data;
      expect(Buffer.from(pdfBase64, 'base64').toString('latin1', 0, 4)).toBe(
        '%PDF',
      );
      // Un .xlsx es un ZIP
      expect(Buffer.from(excelBase64, 'base64').toString('latin1', 0, 2)).toBe(
        'PK',
      );
    });
  });

  describe('Error Handling Contract', () => {
    it('should return consistent error format', () => {
      return request(app.getHttpServer())
        .post('/api/calc/rooms/preview')
        .send({})
        .expect(400)
        .expect((res) => {
          expect(res.body).toHaveProperty('message');
          expect(res.body).toHaveProperty('traceId');
          expect(res.body).toHaveProperty('requestId');
          expect(res.body).toHaveProperty('timestamp');
          expect(res.body).toHaveProperty('path', '/api/calc/rooms/preview');
        });
    });

    it('should handle validation errors properly', () => {
      return request(app.getHttpServer())
        .post('/api/calc/rooms/preview')
        .send({
          surfaces: [{ name: '', area_m2: -1 }],
          consumptions: [{ name: 'TV', environment: 'Sala', power_w: 0 }],
        })
        .expect(400)
        .expect((res) => {
          expect(Array.isArray(res.body.errors)).toBe(true);
          expect(res.body.errors).toHaveLength(3);
        });
    });
  });

  describe('Response Headers Contract', () => {
    it('should include required headers in all responses', () => {
      return request(app.getHttpServer())
        .post('/api/calc/rooms/preview')
        .send({
          surfaces: [{ name: 'Sala', area_m2: 20 }],
          consumptions: [{ name: 'TV', environment: 'Sala', power_w: 100 }],
        })
        .expect(200)
        .expect('Content-Type', /application\/json/)
        .expect((res) => {
          expect(res.headers).toHaveProperty('x-request-id');
          expect(res.headers).toHaveProperty('x-trace-id');
        });
    });
  });
});
