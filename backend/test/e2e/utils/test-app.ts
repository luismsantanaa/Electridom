import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../../../src/app.module';
import { configureApp } from '../../../src/config/app.setup';
import { SeedsService } from '../../../src/database/seeds/templates/seeds.service';
import { ArtifactType } from '../../../src/modules/artifact-types/entities/artifact-type.entity';
import { Ampacity } from '../../../src/modules/calculations/entities/ampacity.entity';
import { BreakerCurve } from '../../../src/modules/calculations/entities/breaker-curve.entity';
import { DemandFactor } from '../../../src/modules/calculations/entities/demand-factor.entity';
import { GroundingRules } from '../../../src/modules/calculations/entities/grounding-rules.entity';
import { NormConst } from '../../../src/modules/calculations/entities/norm-const.entity';
import { Resistivity } from '../../../src/modules/calculations/entities/resistivity.entity';
import { EnvironmentType } from '../../../src/modules/environment-types/entities/environment-type.entity';
import { InstallationType } from '../../../src/modules/installation-types/entities/installation-type.entity';
import { NormRule } from '../../../src/modules/rules/entities/norm-rule.entity';
import { RuleSet } from '../../../src/modules/rules/entities/rule-set.entity';
import { normRulesSeed } from '../../../src/modules/rules/seeds/norm-rules.seed';
import { userFixtures } from '../fixtures/project-payloads';

/** La aplicación completa, configurada igual que en main.ts. */
export async function createTestApp(): Promise<INestApplication> {
  const moduleFixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleFixture.createNestApplication();
  configureApp(app);
  await app.init();
  return app;
}

/** Vacía todas las tablas de la base de datos de pruebas. */
export async function resetDatabase(app: INestApplication): Promise<void> {
  const dataSource = app.get(DataSource);
  const { database } = dataSource.options;
  if (!String(database).includes('test')) {
    throw new Error(
      `Los tests E2E solo pueden vaciar una base de pruebas, no "${String(database)}"`,
    );
  }
  const tables = dataSource.entityMetadatas
    .filter((entity) => entity.tableType === 'regular')
    .map((entity) => `"${entity.tableName}"`);
  await dataSource.query(
    `TRUNCATE ${[...new Set(tables)].join(', ')} RESTART IDENTITY CASCADE`,
  );
}

/** Carga los datos normativos y de catálogo que la aplicación necesita para calcular. */
export async function seedReferenceData(app: INestApplication): Promise<void> {
  const dataSource = app.get(DataSource);
  const seeds = new SeedsService(
    dataSource.getRepository(InstallationType),
    dataSource.getRepository(EnvironmentType),
    dataSource.getRepository(ArtifactType),
    dataSource.getRepository(NormConst),
    dataSource.getRepository(DemandFactor),
    dataSource.getRepository(Ampacity),
    dataSource.getRepository(BreakerCurve),
    dataSource.getRepository(Resistivity),
    dataSource.getRepository(GroundingRules),
    dataSource,
  );
  await seeds.seed();
}

/** Carga el conjunto de reglas que usa la vista previa de cálculos. */
export async function seedRules(app: INestApplication): Promise<void> {
  const dataSource = app.get(DataSource);
  const ruleSet = await dataSource.getRepository(RuleSet).save({
    name: 'Test Rules',
    status: 'ACTIVE' as const,
    description: 'Test rule set for e2e tests',
  });
  await dataSource
    .getRepository(NormRule)
    .save(normRulesSeed.map((rule) => ({ ...rule, ruleSet })));
}

/** Registra al usuario de pruebas y devuelve lo que necesita para entrar. */
export async function registerTestUser(
  app: INestApplication,
): Promise<{ email: string; password: string }> {
  const { username, email, password, firstName, lastName } =
    userFixtures.testUser;
  await request(app.getHttpServer())
    .post('/api/auth/register')
    .send({ username, email, password, name: firstName, apellido: lastName })
    .expect(201);
  return { email, password };
}
