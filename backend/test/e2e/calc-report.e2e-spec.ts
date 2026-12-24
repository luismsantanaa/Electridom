import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import * as XLSX from 'xlsx';
import {
  createTestApp,
  resetDatabase,
  seedReferenceData,
} from './utils/test-app';

describe('CalcReportController (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
    await resetDatabase(app);
    await seedReferenceData(app);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('POST /calc/report', () => {
    it('should generate report with complete data', () => {
      const requestData = {
        roomsData: {
          surfaces: [{ name: 'Habitación 1', area_m2: 12 }],
          consumptions: [
            { name: 'Lámpara', environment: 'Habitación 1', power_w: 60 },
          ],
        },
        demandData: {
          cargas_por_categoria: [
            { category: 'lighting_general', carga_va: 1200 },
            { category: 'tomas_generales', carga_va: 2400 },
          ],
          totales: { carga_total_va: 3600, voltage_v: 120, phases: 1 },
        },
        circuitsData: {
          cargas_diversificadas: [
            { category: 'lighting_general', carga_diversificada_va: 1200 },
          ],
          system: { voltage_v: 120, phases: 1, system_type: 1 },
        },
        feederData: {
          circuitos_ramales: [
            {
              id_circuito: 'CIRC-001',
              name: 'Iluminación Habitación 1',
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
          parameters: {
            longitud_alimentador_m: 50,
            material_conductor: 'Cu',
            max_caida_ramal_pct: 3,
            max_caida_total_pct: 5,
          },
        },
        groundingData: {
          system: {
            voltage_v: 120,
            phases: 1,
            corriente_total_a: 8.5,
            carga_total_va: 1020,
          },
          feeder: {
            current_a: 8.5,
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
        },
        installationType: 'residencial',
        electricalSystem: 'Monofásico 120V',
      };

      return request(app.getHttpServer())
        .post('/api/calc/report')
        .send(requestData)
        .expect(200)
        .expect((res) => {
          expect(res.body.data).toHaveProperty('pdfBase64');
          expect(res.body.data).toHaveProperty('excelBase64');
          expect(res.body.data).toHaveProperty('metadata');
          expect(res.body.data).toHaveProperty('message');

          expect(res.body.data.metadata).toHaveProperty('pdfHash');
          expect(res.body.data.metadata).toHaveProperty('excelHash');
          expect(res.body.data.metadata).toHaveProperty('calculationDate');
          expect(res.body.data.metadata).toHaveProperty('normsVersion');
          expect(res.body.data.metadata).toHaveProperty('systemVersion');
          expect(res.body.data.metadata).toHaveProperty('installationType');
          expect(res.body.data.metadata).toHaveProperty('electricalSystem');
          expect(res.body.data.metadata).toHaveProperty('totalCurrent');
          expect(res.body.data.metadata).toHaveProperty('totalLoad');
          expect(res.body.data.metadata).toHaveProperty('circuitCount');
          expect(res.body.data.metadata).toHaveProperty('generalStatus');
          expect(res.body.data.metadata).toHaveProperty('observations');

          expect(res.body.data.metadata.installationType).toBe('residencial');
          expect(res.body.data.metadata.electricalSystem).toBe(
            'Monofásico 120V',
          );
          expect(res.body.data.metadata.normsVersion).toBe('NEC 2023 + RIE RD');
          expect(res.body.data.metadata.systemVersion).toBe('1.0.0');
          expect(res.body.data.message).toBe('Reporte generado exitosamente');

          expect(res.headers['x-pdf-hash']).toBeDefined();
          expect(res.headers['x-excel-hash']).toBeDefined();
          expect(res.headers['x-report-date']).toBeDefined();
        });
    });

    it('should include the calculated results in the files', async () => {
      const system = {
        voltage_v: 120,
        phases: 1,
        corriente_total_a: 7.41,
        carga_total_va: 888.89,
      };
      const res = await request(app.getHttpServer())
        .post('/api/calc/report')
        .send({
          installationType: 'residencial',
          roomsData: {
            surfaces: [{ name: 'Cocina', area_m2: 10 }],
            consumptions: [
              { name: 'Nevera', environment: 'Cocina', power_w: 900 },
            ],
          },
          demandData: {
            cargas_por_categoria: [
              { category: 'electrodomesticos', carga_va: 1000 },
            ],
            totales: { carga_total_va: 1000, voltage_v: 120, phases: 1 },
          },
          circuitsData: {
            cargas_diversificadas: [
              {
                category: 'electrodomesticos',
                carga_diversificada_va: 850,
                environment: 'Cocina',
              },
            ],
            system: { voltage_v: 120, phases: 1, system_type: 1 },
          },
          feederData: {
            circuitos_ramales: [
              {
                id_circuito: 'C001',
                name: 'Cocina',
                corriente_total_a: 7.08,
                carga_total_va: 850,
                length_m: 15,
              },
            ],
            system,
            parameters: { longitud_alimentador_m: 30 },
          },
          groundingData: {
            system,
            feeder: {
              current_a: 7.41,
              section_mm2: 6,
              material: 'Cu',
              length_m: 30,
            },
            parameters: { main_breaker_amp: 100 },
          },
        })
        .expect(200);

      const { metadata, excelBase64 } = res.body.data;
      expect(metadata).toMatchObject({
        totalLoad: 850,
        totalCurrent: 7.08,
        circuitCount: 1,
      });

      const { Sheets } = XLSX.read(excelBase64, { type: 'base64' });
      const rows = (name: string) =>
        XLSX.utils.sheet_to_json<unknown[]>(Sheets[name], { header: 1 });
      expect(rows('Cargas por Ambiente')[1]).toEqual([
        'Cocina',
        10,
        323,
        0,
        1000,
        0,
        0,
        1323,
      ]);
      expect(rows('Análisis de Demanda')[1]).toEqual([
        'Electrodomésticos',
        1000,
        0.85,
        850,
        100,
      ]);
      expect(rows('Circuitos Ramales')[1]).toEqual([
        'C001',
        'Electrodomésticos: Cocina',
        7.08,
        850,
        '12 AWG (3.31 mm²) Cu',
        '15 A 1P',
        'Cumple',
      ]);
      expect(rows('Caída de Tensión')[1].slice(0, 2)).toEqual(['C001', 15]);
      expect(rows('Puesta a Tierra')[4]).toContain('GEC');
    });

    it('should generate report with minimal data', () => {
      const requestData = {
        installationType: 'comercial',
        electricalSystem: 'Trifásico 208V',
      };

      return request(app.getHttpServer())
        .post('/api/calc/report')
        .send(requestData)
        .expect(200)
        .expect((res) => {
          expect(res.body.data).toHaveProperty('pdfBase64');
          expect(res.body.data).toHaveProperty('excelBase64');
          expect(res.body.data).toHaveProperty('metadata');
          expect(res.body.data).toHaveProperty('message');

          expect(res.body.data.metadata.installationType).toBe('comercial');
          expect(res.body.data.metadata.electricalSystem).toBe(
            'Trifásico 208V',
          );
          expect(res.body.data.metadata.totalCurrent).toBe(0);
          expect(res.body.data.metadata.totalLoad).toBe(0);
          expect(res.body.data.metadata.circuitCount).toBe(0);
        });
    });

    it('should generate report with calculationId', () => {
      const requestData = {
        calculationId: 'calc-12345',
        installationType: 'industrial',
        electricalSystem: 'Trifásico 480V',
      };

      return request(app.getHttpServer())
        .post('/api/calc/report')
        .send(requestData)
        .expect(200)
        .expect((res) => {
          expect(res.body.data).toHaveProperty('pdfBase64');
          expect(res.body.data).toHaveProperty('excelBase64');
          expect(res.body.data).toHaveProperty('metadata');
          expect(res.body.data).toHaveProperty('message');

          expect(res.body.data.metadata.installationType).toBe('industrial');
          expect(res.body.data.metadata.electricalSystem).toBe(
            'Trifásico 480V',
          );
        });
    });

    it('should handle empty request', () => {
      const requestData = {};

      return request(app.getHttpServer())
        .post('/api/calc/report')
        .send(requestData)
        .expect(200)
        .expect((res) => {
          expect(res.body.data).toHaveProperty('pdfBase64');
          expect(res.body.data).toHaveProperty('excelBase64');
          expect(res.body.data).toHaveProperty('metadata');
          expect(res.body.data).toHaveProperty('message');

          expect(res.body.data.metadata.totalCurrent).toBe(0);
          expect(res.body.data.metadata.totalLoad).toBe(0);
          expect(res.body.data.metadata.circuitCount).toBe(0);
        });
    });

    it('should validate installationType enum', () => {
      const requestData = {
        installationType: 'invalid_type',
        electricalSystem: 'Monofásico 120V',
      };

      return request(app.getHttpServer())
        .post('/api/calc/report')
        .send(requestData)
        .expect(400)
        .expect((res) => {
          expect(res.body).toHaveProperty('message');
          expect(Array.isArray(res.body.message)).toBe(true);
          expect(res.body.message).toContain(
            'installationType must be one of the following values: residencial, comercial, industrial',
          );
        });
    });

    it('should validate calculationId as string', () => {
      const requestData = {
        calculationId: 12345, // Should be string
        installationType: 'residencial',
      };

      return request(app.getHttpServer())
        .post('/api/calc/report')
        .send(requestData)
        .expect(400)
        .expect((res) => {
          expect(res.body).toHaveProperty('message');
          expect(Array.isArray(res.body.message)).toBe(true);
          expect(res.body.message).toContain('calculationId must be a string');
        });
    });

    it('should handle partial data with only rooms', () => {
      const requestData = {
        roomsData: {
          surfaces: [{ name: 'Habitación 1', area_m2: 12 }],
          consumptions: [
            { name: 'Lámpara', environment: 'Habitación 1', power_w: 60 },
          ],
        },
        installationType: 'residencial',
      };

      return request(app.getHttpServer())
        .post('/api/calc/report')
        .send(requestData)
        .expect(200)
        .expect((res) => {
          expect(res.body.data).toHaveProperty('pdfBase64');
          expect(res.body.data).toHaveProperty('excelBase64');
          expect(res.body.data).toHaveProperty('metadata');
          expect(res.body.data).toHaveProperty('message');

          expect(res.body.data.metadata.installationType).toBe('residencial');
          expect(res.body.data.metadata.generalStatus).toBeDefined();
        });
    });

    it('should handle partial data with only demand', () => {
      const requestData = {
        demandData: {
          cargas_por_categoria: [
            { category: 'lighting_general', carga_va: 1200 },
            { category: 'tomas_generales', carga_va: 2400 },
          ],
          totales: { carga_total_va: 3600, voltage_v: 120, phases: 1 },
        },
        installationType: 'comercial',
      };

      return request(app.getHttpServer())
        .post('/api/calc/report')
        .send(requestData)
        .expect(200)
        .expect((res) => {
          expect(res.body.data).toHaveProperty('pdfBase64');
          expect(res.body.data).toHaveProperty('excelBase64');
          expect(res.body.data).toHaveProperty('metadata');
          expect(res.body.data).toHaveProperty('message');

          expect(res.body.data.metadata.installationType).toBe('comercial');
          expect(res.body.data.metadata.generalStatus).toBeDefined();
        });
    });

    it('should handle partial data with only circuits', () => {
      const requestData = {
        circuitsData: {
          cargas_diversificadas: [
            { category: 'lighting_general', carga_diversificada_va: 1200 },
          ],
          system: { voltage_v: 120, phases: 1, system_type: 1 },
        },
        installationType: 'industrial',
      };

      return request(app.getHttpServer())
        .post('/api/calc/report')
        .send(requestData)
        .expect(200)
        .expect((res) => {
          expect(res.body.data).toHaveProperty('pdfBase64');
          expect(res.body.data).toHaveProperty('excelBase64');
          expect(res.body.data).toHaveProperty('metadata');
          expect(res.body.data).toHaveProperty('message');

          expect(res.body.data.metadata.installationType).toBe('industrial');
          expect(res.body.data.metadata.generalStatus).toBeDefined();
        });
    });

    it('should handle partial data with only feeder', () => {
      const requestData = {
        feederData: {
          circuitos_ramales: [
            {
              id_circuito: 'CIRC-001',
              name: 'feeder Principal',
              corriente_total_a: 15,
              carga_total_va: 1800,
              length_m: 30,
            },
          ],
          system: {
            voltage_v: 120,
            phases: 1,
            corriente_total_a: 15,
            carga_total_va: 1800,
          },
          parameters: {
            longitud_alimentador_m: 40,
            material_conductor: 'Cu',
            max_caida_ramal_pct: 3,
            max_caida_total_pct: 5,
          },
        },
        installationType: 'residencial',
      };

      return request(app.getHttpServer())
        .post('/api/calc/report')
        .send(requestData)
        .expect(200)
        .expect((res) => {
          expect(res.body.data).toHaveProperty('pdfBase64');
          expect(res.body.data).toHaveProperty('excelBase64');
          expect(res.body.data).toHaveProperty('metadata');
          expect(res.body.data).toHaveProperty('message');

          expect(res.body.data.metadata.installationType).toBe('residencial');
          expect(res.body.data.metadata.generalStatus).toBeDefined();
        });
    });

    it('should handle partial data with only grounding', () => {
      const requestData = {
        groundingData: {
          system: {
            voltage_v: 120,
            phases: 1,
            corriente_total_a: 20,
            carga_total_va: 2400,
          },
          feeder: {
            current_a: 20,
            section_mm2: 16,
            material: 'Cu',
            length_m: 25,
          },
          parameters: {
            main_breaker_amp: 150,
            tipo_instalacion: 'comercial',
            tipo_sistema_tierra: 'TN-S',
            resistividad_suelo_ohm_m: 80,
          },
        },
        installationType: 'comercial',
      };

      return request(app.getHttpServer())
        .post('/api/calc/report')
        .send(requestData)
        .expect(200)
        .expect((res) => {
          expect(res.body.data).toHaveProperty('pdfBase64');
          expect(res.body.data).toHaveProperty('excelBase64');
          expect(res.body.data).toHaveProperty('metadata');
          expect(res.body.data).toHaveProperty('message');

          expect(res.body.data.metadata.installationType).toBe('comercial');
          expect(res.body.data.metadata.generalStatus).toBeDefined();
        });
    });

    it('should return proper content type headers', () => {
      const requestData = {
        installationType: 'residencial',
        electricalSystem: 'Monofásico 120V',
      };

      return request(app.getHttpServer())
        .post('/api/calc/report')
        .send(requestData)
        .expect(200)
        .expect((res) => {
          expect(res.headers['content-type']).toContain('application/json');
          expect(res.headers['x-pdf-hash']).toBeDefined();
          expect(res.headers['x-excel-hash']).toBeDefined();
          expect(res.headers['x-report-date']).toBeDefined();
        });
    });

    it('should generate unique hashes for different requests', async () => {
      const requestData1 = {
        installationType: 'residencial',
        electricalSystem: 'Monofásico 120V',
      };

      const requestData2 = {
        installationType: 'comercial',
        electricalSystem: 'Trifásico 208V',
      };

      const response1 = await request(app.getHttpServer())
        .post('/api/calc/report')
        .send(requestData1)
        .expect(200);

      const response2 = await request(app.getHttpServer())
        .post('/api/calc/report')
        .send(requestData2)
        .expect(200);

      expect(response1.body.data.metadata.pdfHash).not.toBe(
        response2.body.data.metadata.pdfHash,
      );
      expect(response1.body.data.metadata.excelHash).not.toBe(
        response2.body.data.metadata.excelHash,
      );
    });
  });

  describe('POST /calc/report/download', () => {
    it('should download report as binary files', () => {
      const requestData = {
        installationType: 'residencial',
        electricalSystem: 'Monofásico 120V',
      };

      return request(app.getHttpServer())
        .post('/api/calc/report/download')
        .send(requestData)
        .expect(200)
        .expect((res) => {
          expect(res.headers['content-type']).toContain('application/zip');
          expect(res.headers['content-disposition']).toContain('attachment');
          expect(res.headers['content-disposition']).toContain(
            'reporte-electrico-',
          );
          expect(res.headers['x-pdf-hash']).toBeDefined();
          expect(res.headers['x-excel-hash']).toBeDefined();
        });
    });

    it('should validate input for download endpoint', () => {
      const requestData = {
        installationType: 'invalid_type',
      };

      return request(app.getHttpServer())
        .post('/api/calc/report/download')
        .send(requestData)
        .expect(400)
        .expect((res) => {
          expect(res.body).toHaveProperty('message');
          expect(Array.isArray(res.body.message)).toBe(true);
        });
    });
  });
});
