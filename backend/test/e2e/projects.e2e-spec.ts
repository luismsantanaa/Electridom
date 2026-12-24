import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { projectFixtures } from './fixtures/project-payloads';
import { performanceTester } from './utils/performance-test';
import { coverageReporter } from './coverage-report';
import {
  createTestApp,
  registerTestUser,
  resetDatabase,
  seedRules,
} from './utils/test-app';

describe('Projects E2E Tests', () => {
  let app: INestApplication;
  let authToken: string;
  let testProjectId: string;
  let testVersionId: string;

  beforeAll(async () => {
    app = await createTestApp();
    await resetDatabase(app);
    await seedRules(app);

    const credentials = await registerTestUser(app);
    const loginResponse = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send(credentials)
      .expect(200);
    authToken = loginResponse.body.data.access_token;
  });

  beforeEach(async () => {
    // El nombre de un proyecto es único: cada test parte sin proyectos
    await app.get(DataSource).query('TRUNCATE projects CASCADE');
  });

  afterAll(async () => {
    await app.close();
  });

  describe('POST /v1/projects', () => {
    it('should create project with calculation successfully', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'POST /v1/projects - Create with calculation',
        'POST',
        '/api/v1/projects',
        projectFixtures.valid.minimal,
        authToken,
        201,
        2000,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(201);

      const response = result.response;
      expect(response.body.data).toHaveProperty('projectId');
      expect(response.body.data).toHaveProperty('projectName');
      expect(response.body.data).toHaveProperty('status');
      expect(response.body.data).toHaveProperty('createdAt');
      expect(response.body.data).toHaveProperty('latestVersion');

      // Guardar ID para tests posteriores
      testProjectId = response.body.data.projectId;
      testVersionId = response.body.data.latestVersion.versionId;

      coverageReporter.addTestResult({
        test: 'Create project with calculation',
        status: 'PASSED',
        category: 'CRUD',
      });
    });

    it('should create project without calculation successfully', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'POST /v1/projects - Create without calculation',
        'POST',
        '/api/v1/projects',
        projectFixtures.valid.withoutCalculation,
        authToken,
        201,
        2000,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(201);

      const response = result.response;
      expect(response.body.data).toHaveProperty('projectId');
      expect(response.body.data).toHaveProperty('projectName');
      expect(response.body.data).toHaveProperty('status');
      expect(response.body.data.latestVersion).toBeUndefined();

      coverageReporter.addTestResult({
        test: 'Create project without calculation',
        status: 'PASSED',
        category: 'CRUD',
      });
    });

    it('should return 400 for empty project name', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'POST /v1/projects - Empty name',
        'POST',
        '/api/v1/projects',
        projectFixtures.invalid.emptyName,
        authToken,
        400,
        1000,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(400);

      coverageReporter.addTestResult({
        test: 'Create project with empty name',
        status: 'PASSED',
        category: 'Validation',
      });
    });

    it('should return 400 for missing project name', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'POST /v1/projects - Missing name',
        'POST',
        '/api/v1/projects',
        projectFixtures.invalid.missingName,
        authToken,
        400,
        1000,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(400);

      coverageReporter.addTestResult({
        test: 'Create project with missing name',
        status: 'PASSED',
        category: 'Validation',
      });
    });

    it('should return 400 for invalid calculation data', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'POST /v1/projects - Invalid calculation data',
        'POST',
        '/api/v1/projects',
        projectFixtures.invalid.invalidCalculationData,
        authToken,
        400,
        1000,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(400);

      coverageReporter.addTestResult({
        test: 'Create project with invalid calculation data',
        status: 'PASSED',
        category: 'Validation',
      });
    });
  });

  describe('GET /v1/projects', () => {
    beforeEach(async () => {
      // Crear projects de prueba
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${authToken}`)
        .send(projectFixtures.valid.minimal);

      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${authToken}`)
        .send(projectFixtures.valid.complete);
    });

    it('should list projects successfully', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'GET /v1/projects - List projects',
        'GET',
        '/api/v1/projects',
        null,
        authToken,
        200,
        1000,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(200);

      const response = result.response;
      expect(response.body.data).toHaveProperty('data');
      expect(response.body.data).toHaveProperty('page');
      expect(response.body.data).toHaveProperty('pageSize');
      expect(response.body.data).toHaveProperty('total');
      expect(Array.isArray(response.body.data.data)).toBe(true);
      expect(response.body.data.data.length).toBeGreaterThan(0);

      coverageReporter.addTestResult({
        test: 'List projects',
        status: 'PASSED',
        category: 'CRUD',
      });
    });

    it('should list projects with pagination', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'GET /v1/projects - List with pagination',
        'GET',
        '/api/v1/projects?page=1&pageSize=1',
        null,
        authToken,
        200,
        1000,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(200);

      const response = result.response;
      expect(response.body.data.page).toBe(1);
      expect(response.body.data.pageSize).toBe(1);
      expect(response.body.data.data.length).toBeLessThanOrEqual(1);

      coverageReporter.addTestResult({
        test: 'List projects with pagination',
        status: 'PASSED',
        category: 'CRUD',
      });
    });

    it('should list projects with search query', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'GET /v1/projects - List with search',
        'GET',
        '/api/v1/projects?q=Completa',
        null,
        authToken,
        200,
        1000,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(200);

      const response = result.response;
      expect(response.body.data.data.length).toBeGreaterThan(0);
      expect(response.body.data.data[0].projectName).toContain('Completa');

      coverageReporter.addTestResult({
        test: 'List projects with search',
        status: 'PASSED',
        category: 'CRUD',
      });
    });
  });

  describe('POST /v1/projects/:projectId/versions', () => {
    beforeEach(async () => {
      // Crear project de prueba
      const createResponse = await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${authToken}`)
        .send(projectFixtures.valid.minimal);

      testProjectId = createResponse.body.data.projectId;
    });

    it('should create new version successfully', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'POST /v1/projects/:id/versions - Create version',
        'POST',
        `/api/v1/projects/${testProjectId}/versions`,
        projectFixtures.versions.version2,
        authToken,
        201,
        2000,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(201);

      const response = result.response;
      expect(response.body.data).toHaveProperty('versionId');
      expect(response.body.data).toHaveProperty('versionNumber');
      expect(response.body.data).toHaveProperty('createdAt');
      expect(response.body.data).toHaveProperty('rulesSignature');
      expect(response.body.data).toHaveProperty('output.totales');

      testVersionId = response.body.data.versionId;

      coverageReporter.addTestResult({
        test: 'Create project version',
        status: 'PASSED',
        category: 'Versioning',
      });
    });

    it('should return 404 for non-existent project', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'POST /v1/projects/:id/versions - Non-existent project',
        'POST',
        '/api/v1/projects/non-existent-id/versions',
        projectFixtures.versions.version1,
        authToken,
        404,
        1000,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(404);

      coverageReporter.addTestResult({
        test: 'Create version for non-existent project',
        status: 'PASSED',
        category: 'Error Handling',
      });
    });
  });

  describe('GET /v1/projects/:projectId/versions/:versionId', () => {
    beforeEach(async () => {
      // Crear project y versión de prueba
      const createResponse = await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${authToken}`)
        .send(projectFixtures.valid.minimal);

      testProjectId = createResponse.body.data.projectId;
      testVersionId = createResponse.body.data.latestVersion.versionId;
    });

    it('should get version successfully', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'GET /v1/projects/:id/versions/:versionId - Get version',
        'GET',
        `/api/v1/projects/${testProjectId}/versions/${testVersionId}`,
        null,
        authToken,
        200,
        1000,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(200);

      const response = result.response;
      expect(response.body.data).toHaveProperty('versionId');
      expect(response.body.data).toHaveProperty('versionNumber');
      expect(response.body.data).toHaveProperty('createdAt');
      expect(response.body.data).toHaveProperty('rulesSignature');
      expect(response.body.data).toHaveProperty('input');
      expect(response.body.data).toHaveProperty('output.totales');
      expect(response.body.data).toHaveProperty('output.cargasPorAmbiente');
      expect(response.body.data).toHaveProperty('output.propuestaCircuitos');

      coverageReporter.addTestResult({
        test: 'Get project version',
        status: 'PASSED',
        category: 'Versioning',
      });
    });

    it('should return 404 for non-existent version', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'GET /v1/projects/:id/versions/:versionId - Non-existent version',
        'GET',
        `/api/v1/projects/${testProjectId}/versions/non-existent-version`,
        null,
        authToken,
        404,
        1000,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(404);

      coverageReporter.addTestResult({
        test: 'Get non-existent version',
        status: 'PASSED',
        category: 'Error Handling',
      });
    });
  });

  describe('PUT and PATCH /v1/projects/:projectId', () => {
    beforeEach(async () => {
      // Crear project de prueba
      const createResponse = await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${authToken}`)
        .send(projectFixtures.valid.minimal);

      testProjectId = createResponse.body.data.projectId;
    });

    it('should update project name successfully', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'PUT /v1/projects/:id - Update name',
        'PUT',
        `/api/v1/projects/${testProjectId}`,
        { name: projectFixtures.updates.nameOnly.projectName },
        authToken,
        200,
        1000,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(200);

      const response = result.response;
      expect(response.body.data.name).toBe(
        projectFixtures.updates.nameOnly.projectName,
      );

      coverageReporter.addTestResult({
        test: 'Update project name',
        status: 'PASSED',
        category: 'CRUD',
      });
    });

    it('should update project status successfully', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'PATCH /v1/projects/:id - Update status',
        'PATCH',
        `/api/v1/projects/${testProjectId}`,
        projectFixtures.updates.statusOnly,
        authToken,
        200,
        1000,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(200);

      const response = result.response;
      expect(response.body.data.status).toBe(
        projectFixtures.updates.statusOnly.status,
      );

      coverageReporter.addTestResult({
        test: 'Update project status',
        status: 'PASSED',
        category: 'CRUD',
      });
    });

    it('should return 404 for non-existent project', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'PATCH /v1/projects/:id - Non-existent project',
        'PATCH',
        '/api/v1/projects/non-existent-id',
        projectFixtures.updates.statusOnly,
        authToken,
        404,
        1000,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(404);

      coverageReporter.addTestResult({
        test: 'Update non-existent project',
        status: 'PASSED',
        category: 'Error Handling',
      });
    });
  });

  describe('GET /v1/projects/:projectId/export', () => {
    beforeEach(async () => {
      // Crear project de prueba
      const createResponse = await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${authToken}`)
        .send(projectFixtures.valid.complete);

      testProjectId = createResponse.body.data.projectId;
    });

    it('should export project successfully', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'GET /v1/projects/:id/export - Export project',
        'GET',
        `/api/v1/projects/${testProjectId}/export`,
        null,
        authToken,
        200,
        2000,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(200);

      const response = result.response;
      expect(response.body.data).toHaveProperty('project');
      expect(response.body.data).toHaveProperty('versions');
      expect(response.body.data.project).toHaveProperty('projectId');
      expect(response.body.data.project).toHaveProperty('projectName');
      expect(Array.isArray(response.body.data.versions)).toBe(true);

      coverageReporter.addTestResult({
        test: 'Export project',
        status: 'PASSED',
        category: 'Export',
      });
    });

    it('should return 404 for non-existent project', async () => {
      const result = await performanceTester.testEndpoint(
        app,
        'GET /v1/projects/:id/export - Non-existent project',
        'GET',
        '/api/v1/projects/non-existent-id/export',
        null,
        authToken,
        404,
        1000,
      );

      expect(result.passed).toBe(true);
      expect(result.statusCode).toBe(404);

      coverageReporter.addTestResult({
        test: 'Export non-existent project',
        status: 'PASSED',
        category: 'Error Handling',
      });
    });
  });

  // Test de cobertura y performance al final
  afterAll(() => {
    console.log('\n📊 Projects E2E Tests Summary:');
    performanceTester.printSummary();
    coverageReporter.printReport();
  });
});
