import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { Workbook } from 'exceljs';
import { REFERENCE_DWELLINGS } from '../../src/modules/dwelling/engine/reference-dwellings';
import { NormRule } from '../../src/modules/rules/entities/norm-rule.entity';
import { RuleSet } from '../../src/modules/rules/entities/rule-set.entity';
import { createTestApp, resetDatabase, signIn } from './utils/test-app';

const { input } = REFERENCE_DWELLINGS[3];

describe('Dwelling calculation', () => {
  let app: INestApplication;
  let auth: { Authorization: string };

  beforeAll(async () => {
    app = await createTestApp();
    await resetDatabase(app);
    auth = await signIn(app);
  });

  afterAll(() => app.close());

  const post = (path: string, body: unknown) =>
    request(app.getHttpServer())
      .post(`/api/v1/dwelling/${path}`)
      .set(auth)
      .send(body as object);

  it.each(REFERENCE_DWELLINGS.map((d) => [d.name, d] as const))(
    'calculates %s through the API',
    async (_, dwelling) => {
      const { body } = await post('calculate', dwelling.input).expect(200);

      expect(body.data.result.demand.demandVA).toBeCloseTo(
        dwelling.demandVA,
        1,
      );
      expect(body.data.result.feeder.mainBreaker).toBe(dwelling.mainBreaker);
      // The diagram shows the same circuits
      for (const circuit of body.data.result.circuits) {
        expect(body.data.diagram).toContain(`data-circuit="${circuit.id}"`);
      }
    },
  );

  it.each([
    ['no rooms', { ...input, rooms: [] }],
    ['an unknown service', { ...input, service: '440' }],
    ['a negative area', { ...input, rooms: [{ name: 'Sala', areaM2: -4 }] }],
    [
      'equipment in a missing room',
      {
        ...input,
        equipment: [
          { name: 'Horno', room: 'Azotea', kind: 'fixed', watts: 900 },
        ],
      },
    ],
    ['repeated rooms', { ...input, rooms: [input.rooms[0], ...input.rooms] }],
  ])('rejects %s', async (_, body) => {
    await post('calculate', body).expect(400);
  });

  it('gives the report as PDF and as a workbook with the same circuits', async () => {
    const pdf = await post('report', {
      title: 'Casa <de> prueba',
      format: 'pdf',
      input,
    })
      .buffer()
      .expect(200)
      .expect('content-type', 'application/pdf');
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');

    const xlsx = await post('report', { title: 'Casa', format: 'xlsx', input })
      .buffer()
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const book = new Workbook();
    await book.xlsx.load(xlsx.body);
    const { body } = await post('calculate', input).expect(200);
    const ids = book.getWorksheet('Circuitos')!.getColumn(1).values.slice(2);
    expect(ids).toEqual(
      body.data.result.circuits.map((c: { id: string }) => c.id),
    );
  });

  it('lists the materials, with the prices of each user', async () => {
    const other = await signIn(app, 'materiales');
    const setPrice = (code: string, price: unknown) =>
      request(app.getHttpServer())
        .put('/api/v1/dwelling/material-price')
        .set(auth)
        .send({ code, price });
    const materials = async (who = auth) =>
      (
        await request(app.getHttpServer())
          .post('/api/v1/dwelling/calculate')
          .set(who)
          .send(input)
          .expect(200)
      ).body.data.materials;
    const rod = async (who = auth) =>
      (await materials(who)).lines.find(
        (l: { code: string }) => l.code === 'ground-rod',
      );

    const before = await materials();
    expect(await rod()).toMatchObject({ quantity: 2, own: null, low: null });
    await setPrice('ground-rod', 1000).expect(204);
    await setPrice('ground-rod', 1200).expect(204);
    const after = await materials();
    expect(await rod()).toMatchObject({ own: 1200, low: 1200, high: 1200 });
    expect(after.low).toBeCloseTo(before.low + 2400, 1);
    expect(after.missing).toBe(before.missing - 1);
    expect(await rod(other)).toMatchObject({ own: null });

    await setPrice('ground-rod', null).expect(204);
    expect(await rod()).toMatchObject({ own: null });
    await setPrice('ground-rod', -1).expect(400);
    await setPrice('../x', 1).expect(400);
    await setPrice('ground-rod', 'mucho').expect(400);
  });

  it('uses the active rule set, and says so', async () => {
    const dataSource = app.get(DataSource);
    const before = await post('calculate', input).expect(200);
    const ruleSet = await dataSource.getRepository(RuleSet).save({
      name: 'Local',
      status: 'ACTIVE' as const,
    });
    await dataSource.getRepository(NormRule).save({
      code: 'LIGHTING_VA_PER_M2',
      description: 'Prueba',
      numericValue: '50',
      unit: 'VA/m²',
      category: 'DEMANDA',
      isDefault: false,
      ruleSet,
    });

    const after = await post('calculate', input).expect(200);
    const rules = await request(app.getHttpServer())
      .get('/api/v1/dwelling/rules')
      .set(auth)
      .expect(200);

    expect(after.body.data.result.demand.demandVA).toBeGreaterThan(
      before.body.data.result.demand.demandVA,
    );
    expect(rules.body.data.rules).toContainEqual(
      expect.objectContaining({
        code: 'LIGHTING_VA_PER_M2',
        value: 50,
        defaultValue: 33,
      }),
    );
  });

  it('keeps the equipment each user adds to the catalog', async () => {
    const own = {
      name: 'Horno de pizza',
      kind: 'fixed',
      watts: 3200,
      connection: '240',
    };
    await post('equipment', own).expect(201);
    await post('equipment', { ...own, watts: 3000 }).expect(201);
    const other = await signIn(app, 'dos');
    const list = async (who: { Authorization: string }) =>
      (
        await request(app.getHttpServer())
          .get('/api/v1/dwelling/equipment')
          .set(who)
          .expect(200)
      ).body.data as { id?: string; name: string; watts: number }[];

    const mine = (await list(auth)).filter((e) => e.name === own.name);
    expect(mine).toEqual([expect.objectContaining({ watts: 3000 })]);
    expect((await list(other)).some((e) => e.name === own.name)).toBe(false);

    const remove = (who: { Authorization: string }) =>
      request(app.getHttpServer())
        .delete(`/api/v1/dwelling/equipment/${mine[0].id}`)
        .set(who);
    await remove(other).expect(404);
    await remove(auth).expect(204);
  });
});
