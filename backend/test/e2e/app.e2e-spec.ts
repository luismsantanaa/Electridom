import { INestApplication } from '@nestjs/common';
import { calculationFixtures } from './fixtures/calculation-payloads';
import { performanceTester } from './utils/performance-test';
import { coverageReporter } from './coverage-report';
import { createTestApp, resetDatabase, seedRules } from './utils/test-app';

describe('Calculations E2E Tests (payload sizes)', () => {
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
    it('should calculate preview with minimal payload', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'POST /v1/calculations/preview - Minimal payload',
        'POST',
        '/api/v1/calculations/preview',
        calculationFixtures.minimal,
        undefined,
        200,
        800,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(200);

      const response = result.response;
      expect(response.body.data).toHaveProperty('totales');
      expect(response.body.data).toHaveProperty('cargasPorAmbiente');
      expect(response.body.data).toHaveProperty('propuestaCircuitos');
      expect(response.body.data).toHaveProperty('warnings');

      coverageReporter.addTestResult({
        test: 'Calculate preview with minimal payload',
        status: 'PASSED',
        category: 'Happy Path',
      });
    });

    it('should calculate preview with medium payload', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'POST /v1/calculations/preview - Medium payload',
        'POST',
        '/api/v1/calculations/preview',
        calculationFixtures.medium,
        undefined,
        200,
        800,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(200);

      const response = result.response;
      expect(response.body.data).toHaveProperty('totales');
      expect(response.body.data).toHaveProperty('cargasPorAmbiente');
      expect(response.body.data).toHaveProperty('propuestaCircuitos');
      expect(response.body.data).toHaveProperty('warnings');

      coverageReporter.addTestResult({
        test: 'Calculate preview with medium payload',
        status: 'PASSED',
        category: 'Happy Path',
      });
    });

    it('should calculate preview with large payload', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'POST /v1/calculations/preview - Large payload',
        'POST',
        '/api/v1/calculations/preview',
        calculationFixtures.large,
        undefined,
        200,
        800,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(200);

      const response = result.response;
      expect(response.body.data).toHaveProperty('totales');
      expect(response.body.data).toHaveProperty('cargasPorAmbiente');
      expect(response.body.data).toHaveProperty('propuestaCircuitos');
      expect(response.body.data).toHaveProperty('warnings');

      coverageReporter.addTestResult({
        test: 'Calculate preview with large payload',
        status: 'PASSED',
        category: 'Happy Path',
      });
    });

    it('should return 400 for empty surfaces', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'POST /v1/calculations/preview - Empty surfaces',
        'POST',
        '/api/v1/calculations/preview',
        calculationFixtures.invalid.emptySuperficies,
        undefined,
        400,
        1000,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(400);

      coverageReporter.addTestResult({
        test: 'Calculate preview with empty surfaces',
        status: 'PASSED',
        category: 'Validation',
      });
    });

    it('should return 400 for negative area', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'POST /v1/calculations/preview - Negative area',
        'POST',
        '/api/v1/calculations/preview',
        calculationFixtures.invalid.negativeArea,
        undefined,
        400,
        1000,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(400);

      coverageReporter.addTestResult({
        test: 'Calculate preview with negative area',
        status: 'PASSED',
        category: 'Validation',
      });
    });

    it('should return 400 for negative watts', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'POST /v1/calculations/preview - Negative watts',
        'POST',
        '/api/v1/calculations/preview',
        calculationFixtures.invalid.negativeWatts,
        undefined,
        400,
        1000,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(400);

      coverageReporter.addTestResult({
        test: 'Calculate preview with negative watts',
        status: 'PASSED',
        category: 'Validation',
      });
    });

    it('should return 400 for duplicate environment', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'POST /v1/calculations/preview - Duplicate environment',
        'POST',
        '/api/v1/calculations/preview',
        calculationFixtures.invalid.duplicateEnvironment,
        undefined,
        400,
        1000,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(400);

      coverageReporter.addTestResult({
        test: 'Calculate preview with duplicate environment',
        status: 'PASSED',
        category: 'Validation',
      });
    });

    it('should return 400 for consumption in non-existent environment', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'POST /v1/calculations/preview - Consumption in non-existent environment',
        'POST',
        '/api/v1/calculations/preview',
        calculationFixtures.invalid.consumptionInNonExistentEnvironment,
        undefined,
        400,
        1000,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(400);

      coverageReporter.addTestResult({
        test: 'Calculate preview with consumption in non-existent environment',
        status: 'PASSED',
        category: 'Validation',
      });
    });

    it('should return 400 for invalid tension', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'POST /v1/calculations/preview - Invalid tension',
        'POST',
        '/api/v1/calculations/preview',
        calculationFixtures.invalid.invalidTension,
        undefined,
        400,
        1000,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(400);

      coverageReporter.addTestResult({
        test: 'Calculate preview with invalid tension',
        status: 'PASSED',
        category: 'Validation',
      });
    });

    it('should return 400 for missing required fields', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'POST /v1/calculations/preview - Missing required fields',
        'POST',
        '/api/v1/calculations/preview',
        calculationFixtures.invalid.missingRequiredFields,
        undefined,
        400,
        1000,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(400);

      coverageReporter.addTestResult({
        test: 'Calculate preview with missing required fields',
        status: 'PASSED',
        category: 'Validation',
      });
    });
  });

  // Test de cobertura y performance al final
  afterAll(() => {
    console.log('\n📊 Calculations E2E Tests Summary:');
    performanceTester.printSummary();
    coverageReporter.printReport();
  });
});
