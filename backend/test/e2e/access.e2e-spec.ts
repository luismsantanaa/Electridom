import { INestApplication, RequestMethod } from '@nestjs/common';
import {
  DiscoveryModule,
  DiscoveryService,
  MetadataScanner,
  Reflector,
} from '@nestjs/core';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/config/app.setup';
import { resetDatabase, signIn } from './utils/test-app';

/** The only routes that answer without a session. */
const PUBLIC = [
  'POST /auth/register',
  'POST /auth/login',
  'POST /auth/refresh',
  'POST /auth/logout',
  'GET /health',
  'GET /metrics',
  'GET /.well-known/jwks.json',
  'ALL /plans/health',
];

describe('Access', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule, DiscoveryModule],
    }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    await resetDatabase(app);
  });

  afterAll(() => app.close());

  const routes = () => {
    const reflector = app.get(Reflector);
    const scanner = app.get(MetadataScanner);
    return app
      .get(DiscoveryService)
      .getControllers()
      .flatMap(({ instance, metatype }) =>
        scanner
          .getAllMethodNames(Object.getPrototypeOf(instance))
          .flatMap((name) => {
            const handler = instance[name];
            const method = reflector.get<RequestMethod>(
              METHOD_METADATA,
              handler,
            );
            if (method === undefined) return [];
            const path = [
              reflector.get<string>(PATH_METADATA, metatype!),
              reflector.get<string>(PATH_METADATA, handler),
            ]
              .map((p) => p.replace(/^\/|\/$/g, ''))
              .filter(Boolean)
              .join('/');
            return [{ method: RequestMethod[method], path: `/${path}` }];
          }),
      );
  };

  it('asks for a session on every route but the public ones', async () => {
    const all = routes();
    expect(all.length).toBeGreaterThan(40);

    const open: string[] = [];
    for (const { method, path } of all) {
      const url = `/api${path}`.replace(/\*path/, 'x').replace(/:\w+/g, 'x');
      const verb = method === 'ALL' ? 'get' : method.toLowerCase();
      const response = await request(app.getHttpServer())[verb](url);
      if (response.status !== 401) open.push(`${method} ${path}`);
    }

    expect(open.filter((route) => !PUBLIC.includes(route))).toEqual([]);
  });

  it('lets only administrators and engineers change the rules', async () => {
    const auth = await signIn(app, 'cliente');
    const http = request(app.getHttpServer());
    const change = (value: number) =>
      http
        .put('/api/v1/dwelling/rules')
        .set(auth)
        .send({ reason: 'Prueba', rules: [{ code: 'LIGHTING_VA_PER_M2', value }] });
    const current = async () =>
      (
        await http.get('/api/v1/dwelling/rules').set(auth).expect(200)
      ).body.data.rules.find((r: { code: string }) => r.code === 'LIGHTING_VA_PER_M2').value;

    await change(40).expect(403);
    expect(await current()).toBe(33);

    await app
      .get(DataSource)
      .query(`UPDATE users SET role = 'ingeniero' WHERE email = 'cliente@e2e.test'`);
    await change(40).expect(200);
    await change(45).expect(200);
    expect(await current()).toBe(45);
    // Back to the value of the code
    await change(33).expect(200);
    expect(await current()).toBe(33);
    await change(-1).expect(400);

    const { body } = await http.get('/api/v1/rulesets').set(auth).expect(200);
    expect(body.data.data.every((r: { status: string }) => r.status === 'RETIRED')).toBe(true);
    expect(body.data.total).toBe(3);
    const log = await app
      .get(DataSource)
      .query('SELECT "changeType", "beforeValue", "afterValue" FROM rule_change_logs ORDER BY creation_date');
    expect(log).toEqual([
      { changeType: 'CREATE', beforeValue: null, afterValue: 40 },
      { changeType: 'UPDATE', beforeValue: 40, afterValue: 45 },
      { changeType: 'DELETE', beforeValue: 45, afterValue: null },
    ]);
  });
});
