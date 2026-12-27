import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { REFERENCE_DWELLINGS } from '../../src/modules/dwelling/engine/reference-dwellings';
import { LlmGateway } from '../../src/modules/llm/llm.gateway';
import { createTestApp, resetDatabase, signIn } from './utils/test-app';

const { input } = REFERENCE_DWELLINGS[1];
const bigger = REFERENCE_DWELLINGS[3].input;
const MISSING = '11111111-1111-4111-8111-111111111111';

describe('Projects', () => {
  let app: INestApplication;
  let auth: { Authorization: string };
  let other: { Authorization: string };

  beforeAll(async () => {
    app = await createTestApp();
    await resetDatabase(app);
    auth = await signIn(app);
    other = await signIn(app, 'dos');
  });

  beforeEach(() => app.get(DataSource).query('TRUNCATE projects CASCADE'));

  afterAll(() => app.close());

  const call = (
    method: 'get' | 'post' | 'patch' | 'delete',
    path = '',
    body?: unknown,
    who = auth,
  ) =>
    request(app.getHttpServer())
      [method](`/api/v1/projects${path}`)
      .set(who)
      .send(body as object);

  const create = async (projectName = 'Casa', extra: object = {}) =>
    (
      await call('post', '', {
        projectName,
        version: { input },
        ...extra,
      }).expect(201)
    ).body.data;

  it('saves a complete run and gives it back exactly', async () => {
    const project = await create();
    const versionId = project.latestVersion.versionId;
    const { body } = await call(
      'get',
      `/${project.projectId}/versions/${versionId}`,
    ).expect(200);

    expect(body.data.input).toEqual(input);
    expect(body.data.result.demand.demandVA).toBeCloseTo(
      REFERENCE_DWELLINGS[1].demandVA,
      1,
    );
    expect(body.data.diagram).toContain('<svg');
    expect(body.data.legacy).toBe(false);
  });

  it('adds versions without touching the ones before', async () => {
    const { projectId, latestVersion } = await create();
    const first = () =>
      call('get', `/${projectId}/versions/${latestVersion.versionId}`);
    const before = (await first()).body.data;

    await call('post', `/${projectId}/versions`, {
      input: bigger,
      note: 'Con estufa eléctrica',
      planId: MISSING,
    }).expect(201);

    const { body } = await call('get', `/${projectId}`).expect(200);
    expect(
      body.data.versions.map((v: { versionNumber: number }) => v.versionNumber),
    ).toEqual([2, 1]);
    expect(body.data.latestVersion).toMatchObject({
      note: 'Con estufa eléctrica',
    });
    const after = (await first()).body.data;
    expect({ ...after, traceId: 0 }).toEqual({ ...before, traceId: 0 });
  });

  it('numbers versions saved at the same time one after another', async () => {
    const { projectId } = await create();
    const saved = await Promise.all(
      Array.from({ length: 5 }, () =>
        call('post', `/${projectId}/versions`, { input }),
      ),
    );
    expect(saved.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    expect(saved.map((r) => r.body.data.versionNumber).sort()).toEqual([
      2, 3, 4, 5, 6,
    ]);
  });

  it('hides the projects of someone else', async () => {
    const { projectId, latestVersion } = await create();
    const version = `/${projectId}/versions/${latestVersion.versionId}`;

    await call('get', `/${projectId}`, undefined, other).expect(404);
    await call('get', version, undefined, other).expect(404);
    await call('get', `${version}/report?format=xlsx`, undefined, other).expect(
      404,
    );
    await call('patch', `/${projectId}`, { projectName: 'Mía' }, other).expect(
      404,
    );
    await call('post', `/${projectId}/versions`, { input }, other).expect(404);
    await call('delete', `/${projectId}`, undefined, other).expect(404);
    const { body } = await call('get', '', undefined, other).expect(200);
    expect(body.data.total).toBe(0);
    // Two people may use the same name
    await call('post', '', { projectName: 'Casa' }, other).expect(201);
  });

  it('shows everyone the projects from before owners, with what they saved', async () => {
    const dataSource = app.get(DataSource);
    const [{ id }] = await dataSource.query(
      `INSERT INTO projects (name, status) VALUES ('Vieja', 'ACTIVE') RETURNING id`,
    );
    await dataSource.query(
      `INSERT INTO project_versions (project_id, "versionNumber", "inputSuperficies", "inputConsumos",
         "outputCargasPorAmbiente", "outputTotales", "outputPropuestaCircuitos", "rulesSignature")
       VALUES ($1, 1, '[{"environment":"Sala","areaM2":20}]', '[{"name":"TV","environment":"Sala","watts":120}]',
         '[]', '{"totalConectadaVA":2120,"demandaEstimadaVA":2120}', '[]', 'x')`,
      [id],
    );

    for (const who of [auth, other]) {
      const project = (await call('get', `/${id}`, undefined, who).expect(200))
        .body.data;
      expect(project.latestVersion).toMatchObject({
        legacy: true,
        demandVA: 2120,
      });
      const path = `/${id}/versions/${project.latestVersion.versionId}`;
      const version = (await call('get', path, undefined, who).expect(200)).body
        .data;
      expect(version.previous.surfaces).toEqual([
        { environment: 'Sala', areaM2: 20 },
      ]);
      await call('get', `${path}/report?format=pdf`, undefined, who).expect(
        400,
      );
    }
    // It can go on with the new engine
    await call('post', `/${id}/versions`, { input }).expect(201);
  });

  it('renames, archives, restores and deletes', async () => {
    const { projectId } = await create();
    await create('Otra');
    await call('patch', `/${projectId}`, { projectName: 'Otra' }).expect(409);
    await call('patch', `/${projectId}`, {
      projectName: 'Casa azul',
      description: 'Dos niveles',
    }).expect(200);
    await call('patch', `/${projectId}`, { status: 'ARCHIVED' }).expect(200);
    await call('post', `/${projectId}/versions`, { input }).expect(400);

    const total = async (query = '') =>
      (await call('get', query)).body.data.total;
    expect(await total()).toBe(1);
    expect(await total('?includeArchived=true')).toBe(2);
    expect(await total('?includeArchived=true&q=NIVELES')).toBe(1);

    await call('patch', `/${projectId}`, { status: 'ACTIVE' }).expect(200);
    await call('delete', `/${projectId}`).expect(204);
    await call('get', `/${projectId}`).expect(404);
  });

  it('sorts by what the list shows', async () => {
    await create('Beta');
    await create('Alfa');
    const names = async (order: string) =>
      (
        await call('get', `?sort=projectName&order=${order}`)
      ).body.data.data.map((p: { projectName: string }) => p.projectName);
    expect(await names('asc')).toEqual(['Alfa', 'Beta']);
    expect(await names('desc')).toEqual(['Beta', 'Alfa']);
  });

  it('leaves nothing behind when the run is wrong', async () => {
    await call('post', '', {
      projectName: 'Mala',
      version: { input: { ...input, rooms: [] } },
    }).expect(400);
    expect((await call('get')).body.data.total).toBe(0);
    await call('post', '', { projectName: '' }).expect(400);
    await call('get', '/no-es-un-uuid').expect(404);
    await call('get', `/${MISSING}`).expect(404);
  });

  it('downloads the report of a version', async () => {
    const { projectId, latestVersion } = await create();
    const response = await call(
      'get',
      `/${projectId}/versions/${latestVersion.versionId}/report?format=pdf`,
    )
      .buffer()
      .expect(200);
    expect(response.headers['content-disposition']).toContain('casa.pdf');
    expect(response.body.subarray(0, 5).toString()).toBe('%PDF-');
  });

  describe('AI proposal', () => {
    const answer = (content: string) =>
      jest.spyOn(app.get(LlmGateway), 'generate').mockResolvedValue({
        content,
        model: 'recorded',
        provider: 'test',
      });
    const available = (value: boolean) =>
      jest
        .spyOn(app.get(LlmGateway), 'status')
        .mockResolvedValue({ available: value, external: value });

    afterEach(() => jest.restoreAllMocks());

    it('is saved next to the calculation, which stays the same', async () => {
      available(true);
      const generate = answer(
        '{"summary":"Listo","changes":[{"index":0,"circuit":"Aire","reason":"r"}]}',
      );
      const { projectId, latestVersion } = await create('Privado');
      const path = `/${projectId}/versions/${latestVersion.versionId}`;
      const before = (await call('get', path)).body.data;

      const { body } = await call('post', `${path}/ai-proposal`).expect(200);
      expect(body.data.changes[0]).toMatchObject({
        equipment: 'Aire',
        issues: [],
      });
      // Nothing that tells whose it is
      const sent = JSON.stringify(generate.mock.calls[0][0]);
      expect(sent).not.toMatch(/Privado|e2e/);

      const after = (await call('get', path)).body.data;
      expect(after.aiProposal.summary).toBe('Listo');
      expect(after.result).toEqual(before.result);
      expect(after.input).toEqual(before.input);
      await call('post', `${path}/ai-proposal`, undefined, other).expect(404);
    });

    it('explains when there is no AI, a useless answer or no queries left', async () => {
      const { projectId, latestVersion } = await create();
      const ask = () =>
        call(
          'post',
          `/${projectId}/versions/${latestVersion.versionId}/ai-proposal`,
        );
      available(false);
      await ask().expect(503);

      available(true);
      answer('Lo siento');
      await ask().expect(502);

      await app
        .get(DataSource)
        .query(
          `INSERT INTO audit_logs (action, "userId") SELECT 'AI_PROPOSAL', id FROM users, generate_series(1, 20)`,
        );
      const response = await ask().expect(429);
      expect(JSON.stringify(response.body)).toContain('límite');
    });
  });
});
