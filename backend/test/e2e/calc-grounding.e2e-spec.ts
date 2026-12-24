import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import {
  createTestApp,
  resetDatabase,
  seedReferenceData,
} from './utils/test-app';

describe('CalcGroundingController (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
    await resetDatabase(app);
    await seedReferenceData(app);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('POST /calc/grounding/preview', () => {
    const baseRequest = {
      system: {
        voltage_v: 120,
        phases: 1,
        corriente_total_a: 61.8,
        carga_total_va: 7416,
      },
      feeder: {
        current_a: 61.8,
        section_mm2: 10,
        material: 'Cu',
        length_m: 50,
      },
      parameters: {
        main_breaker_amp: 100,
        tipo_instalacion: 'residencial',
        tipo_sistema_tierra: 'TN-S',
        resistividad_suelo_ohm_m: 100,
      },
      observaciones: ['Instalación residencial monofásica'],
    };

    it('should size grounding system for residential installation', () => {
      return request(app.getHttpServer())
        .post('/api/calc/grounding/preview')
        .send(baseRequest)
        .expect(200)
        .expect((res) => {
          expect(res.body.data.conductor_proteccion).toBeDefined();
          expect(res.body.data.conductor_proteccion.type).toBe('EGC');
          expect(res.body.data.conductor_proteccion.section_mm2).toBe(10);
          expect(res.body.data.conductor_proteccion.calibre_awg).toBe('8');
          expect(res.body.data.conductor_tierra).toBeDefined();
          expect(res.body.data.conductor_tierra.type).toBe('GEC');
          expect(res.body.data.conductor_tierra.section_mm2).toBe(16);
          expect(res.body.data.conductor_tierra.calibre_awg).toBe('6');
          expect(res.body.data.sistema_tierra).toBeDefined();
          expect(res.body.data.sistema_tierra.tipo_sistema).toBe('TN-S');
          expect(res.body.data.sistema_tierra.resistencia_maxima_ohm).toBe(25);
          expect(res.body.data.sistema_tierra.numero_electrodos).toBe(1);
          expect(res.body.data.resumen).toBeDefined();
          expect(res.body.data.resumen.estado).toBe('ESTÁNDAR');
          expect(res.body.data.metadata).toBeDefined();
          expect(res.body.data.metadata.version).toBe('1.0');
        });
    });

    it('should size grounding system for commercial installation', () => {
      const requestData = {
        ...baseRequest,
        parameters: {
          ...baseRequest.parameters,
          main_breaker_amp: 200,
          tipo_instalacion: 'comercial',
          tipo_sistema_tierra: 'TN-C-S',
        },
      };

      return request(app.getHttpServer())
        .post('/api/calc/grounding/preview')
        .send(requestData)
        .expect(200)
        .expect((res) => {
          expect(res.body.data.conductor_proteccion.section_mm2).toBe(25);
          expect(res.body.data.conductor_tierra.section_mm2).toBe(35);
          expect(res.body.data.sistema_tierra.tipo_sistema).toBe('TN-C-S');
          expect(res.body.data.sistema_tierra.resistencia_maxima_ohm).toBe(5);
          expect(res.body.data.sistema_tierra.numero_electrodos).toBe(1);
          expect(res.body.data.resumen.estado).toBe('ESTRICTO');
        });
    });

    it('should size grounding system for industrial installation', () => {
      const requestData = {
        ...baseRequest,
        parameters: {
          ...baseRequest.parameters,
          main_breaker_amp: 600,
          tipo_instalacion: 'industrial',
          tipo_sistema_tierra: 'TT',
        },
      };

      return request(app.getHttpServer())
        .post('/api/calc/grounding/preview')
        .send(requestData)
        .expect(200)
        .expect((res) => {
          expect(res.body.data.conductor_proteccion.section_mm2).toBe(95);
          expect(res.body.data.conductor_tierra.section_mm2).toBe(120);
          expect(res.body.data.sistema_tierra.tipo_sistema).toBe('TT');
          expect(res.body.data.sistema_tierra.resistencia_maxima_ohm).toBe(1);
          expect(res.body.data.sistema_tierra.numero_electrodos).toBe(3);
          expect(res.body.data.sistema_tierra.tipo_electrodo).toBe(
            'Malla de tierra',
          );
          expect(res.body.data.resumen.estado).toBe('CRÍTICO');
        });
    });

    it('should handle TT system with multiple electrodes', () => {
      const requestData = {
        ...baseRequest,
        parameters: {
          ...baseRequest.parameters,
          tipo_sistema_tierra: 'TT',
        },
      };

      return request(app.getHttpServer())
        .post('/api/calc/grounding/preview')
        .send(requestData)
        .expect(200)
        .expect((res) => {
          expect(res.body.data.sistema_tierra.tipo_sistema).toBe('TT');
          expect(res.body.data.sistema_tierra.numero_electrodos).toBe(2);
          expect(res.body.data.sistema_tierra.separacion_electrodos_m).toBe(
            3.0,
          );
        });
    });

    it('should handle IT system with industrial installation', () => {
      const requestData = {
        ...baseRequest,
        parameters: {
          ...baseRequest.parameters,
          tipo_instalacion: 'industrial',
          tipo_sistema_tierra: 'IT',
        },
      };

      return request(app.getHttpServer())
        .post('/api/calc/grounding/preview')
        .send(requestData)
        .expect(200)
        .expect((res) => {
          expect(res.body.data.sistema_tierra.tipo_sistema).toBe('IT');
          expect(res.body.data.sistema_tierra.numero_electrodos).toBe(3);
          expect(res.body.data.sistema_tierra.separacion_electrodos_m).toBe(
            6.0,
          );
        });
    });

    it('should handle high amperage breakers', () => {
      const requestData = {
        ...baseRequest,
        parameters: {
          ...baseRequest.parameters,
          main_breaker_amp: 2000,
        },
      };

      return request(app.getHttpServer())
        .post('/api/calc/grounding/preview')
        .send(requestData)
        .expect(200)
        .expect((res) => {
          expect(res.body.data.conductor_proteccion.section_mm2).toBe(240);
          expect(res.body.data.conductor_tierra.section_mm2).toBe(300);
          expect(res.body.data.conductor_proteccion.calibre_awg).toBe('400');
          expect(res.body.data.conductor_tierra.calibre_awg).toBe('500');
        });
    });

    it('should generate correct observations', () => {
      return request(app.getHttpServer())
        .post('/api/calc/grounding/preview')
        .send(baseRequest)
        .expect(200)
        .expect((res) => {
          expect(res.body.data.observaciones_generales).toBeDefined();
          expect(res.body.data.observaciones_generales).toContain(
            'system de puesta a tierra para breaker de 100A',
          );
          expect(res.body.data.observaciones_generales).toContain(
            'EGC: 10mm² (8)',
          );
          expect(res.body.data.observaciones_generales).toContain(
            'GEC: 16mm² (6)',
          );
          expect(res.body.data.observaciones_generales).toContain(
            'system TN-S con 1 electrodo(s)',
          );
          expect(res.body.data.observaciones_generales).toContain(
            'Resistencia máxima: 25Ω',
          );
        });
    });

    it('should validate required fields', () => {
      const invalidRequest = {
        system: {
          voltage_v: 120,
          phases: 1,
          // Missing corriente_total_a and carga_total_va
        },
        feeder: {
          current_a: 61.8,
          section_mm2: 10,
          material: 'Cu',
          length_m: 50,
        },
        parameters: {
          // Missing main_breaker_amp
          tipo_instalacion: 'residencial',
          tipo_sistema_tierra: 'TN-S',
        },
      };

      return request(app.getHttpServer())
        .post('/api/calc/grounding/preview')
        .send(invalidRequest)
        .expect(400);
    });

    it('should handle negative amperage values', () => {
      const requestData = {
        ...baseRequest,
        parameters: {
          ...baseRequest.parameters,
          main_breaker_amp: -50,
        },
      };

      return request(app.getHttpServer())
        .post('/api/calc/grounding/preview')
        .send(requestData)
        .expect(400);
    });

    it('should handle missing system field', () => {
      const invalidRequest = {
        feeder: {
          current_a: 61.8,
          section_mm2: 10,
          material: 'Cu',
          length_m: 50,
        },
        parameters: {
          main_breaker_amp: 100,
          tipo_instalacion: 'residencial',
          tipo_sistema_tierra: 'TN-S',
        },
      };

      return request(app.getHttpServer())
        .post('/api/calc/grounding/preview')
        .send(invalidRequest)
        .expect(400);
    });

    it('should handle missing feeder field', () => {
      const invalidRequest = {
        system: {
          voltage_v: 120,
          phases: 1,
          corriente_total_a: 61.8,
          carga_total_va: 7416,
        },
        parameters: {
          main_breaker_amp: 100,
          tipo_instalacion: 'residencial',
          tipo_sistema_tierra: 'TN-S',
        },
      };

      return request(app.getHttpServer())
        .post('/api/calc/grounding/preview')
        .send(invalidRequest)
        .expect(400);
    });

    it('should handle missing parameters field', () => {
      const invalidRequest = {
        system: {
          voltage_v: 120,
          phases: 1,
          corriente_total_a: 61.8,
          carga_total_va: 7416,
        },
        feeder: {
          current_a: 61.8,
          section_mm2: 10,
          material: 'Cu',
          length_m: 50,
        },
      };

      return request(app.getHttpServer())
        .post('/api/calc/grounding/preview')
        .send(invalidRequest)
        .expect(400);
    });
  });
});
