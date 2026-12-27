import { MigrationInterface, QueryRunner } from 'typeorm';

/** The whole schema as of December 2026. */
export class Baseline1790000000000 implements MigrationInterface {
  name = 'Baseline1790000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // A database created before migrations worked already has this schema
    if (await queryRunner.hasTable('projects')) return;

    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(
      `CREATE TABLE "audit_logs" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "userId" uuid, "action" character varying(64) NOT NULL, "ip" character varying(64), "userAgent" character varying(256), "detail" text, "traceId" character varying(64), "createdAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_1bb179d048bbc581caa3b013439" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_8873ff53e998ead3c10a6b213b" ON "audit_logs" ("traceId") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_0ec936941eb8556fcd7a1f0eae" ON "audit_logs" ("action", "createdAt") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_99e589da8f9e9326ee0d01a028" ON "audit_logs" ("userId", "createdAt") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."users_role_enum" AS ENUM('admin', 'ingeniero', 'tecnico', 'cliente', 'auditor')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."users_estado_enum" AS ENUM('activo', 'inactivo', 'suspendido')`,
    );
    await queryRunner.query(
      `CREATE TABLE "users" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "usr_create" character varying(100), "usr_update" character varying(100), "creation_date" TIMESTAMP NOT NULL DEFAULT now(), "update_date" TIMESTAMP NOT NULL DEFAULT now(), "active" boolean NOT NULL DEFAULT true, "username" character varying(50) NOT NULL, "email" character varying(100) NOT NULL, "password" character varying(255) NOT NULL, "name" character varying(50) NOT NULL, "apellido" character varying(50) NOT NULL, "role" "public"."users_role_enum" NOT NULL DEFAULT 'cliente', "estado" "public"."users_estado_enum" NOT NULL DEFAULT 'activo', "telefono" character varying(15), "empresa" character varying(200), "cedula" character varying(50), "ultimoAcceso" TIMESTAMP, CONSTRAINT "UQ_fe0bb3f6520ee0469504521e710" UNIQUE ("username"), CONSTRAINT "UQ_97672ac88f789774dd47f7c8be3" UNIQUE ("email"), CONSTRAINT "PK_a3ffb1c0c8416b9fc6f907b7433" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "norm_rules" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "usr_create" character varying(100), "usr_update" character varying(100), "creation_date" TIMESTAMP NOT NULL DEFAULT now(), "update_date" TIMESTAMP NOT NULL DEFAULT now(), "active" boolean NOT NULL DEFAULT true, "ruleSetId" uuid, "code" character varying(100) NOT NULL, "description" character varying NOT NULL, "numericValue" numeric(12,3) NOT NULL, "unit" character varying NOT NULL, "category" character varying NOT NULL, "source" character varying, "isDefault" boolean NOT NULL DEFAULT true, CONSTRAINT "PK_5168c15dba2083678ff6b4b300a" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_308f3d208a460415bac8f734d9" ON "norm_rules" ("ruleSetId", "code") `,
    );
    await queryRunner.query(
      `CREATE TABLE "rule_sets" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "usr_create" character varying(100), "usr_update" character varying(100), "creation_date" TIMESTAMP NOT NULL DEFAULT now(), "update_date" TIMESTAMP NOT NULL DEFAULT now(), "active" boolean NOT NULL DEFAULT true, "name" character varying(200) NOT NULL, "description" text, "status" character varying(16) NOT NULL DEFAULT 'DRAFT', "effectiveFrom" TIMESTAMP, "effectiveTo" TIMESTAMP, CONSTRAINT "PK_5fe503c220e68f5cd03bf887677" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_d6295046fbd05aa5a70283caac" ON "rule_sets" ("effectiveFrom", "effectiveTo") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_0cc73966e03f28e2bbc9588c6f" ON "rule_sets" ("status", "effectiveFrom") `,
    );
    await queryRunner.query(
      `CREATE TABLE "rule_change_logs" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "usr_create" character varying(100), "usr_update" character varying(100), "creation_date" TIMESTAMP NOT NULL DEFAULT now(), "update_date" TIMESTAMP NOT NULL DEFAULT now(), "active" boolean NOT NULL DEFAULT true, "ruleSetId" uuid NOT NULL, "ruleCode" character varying(100) NOT NULL, "changeType" character varying(16) NOT NULL, "actor" character varying(100) NOT NULL, "beforeValue" json, "afterValue" json, CONSTRAINT "PK_36df5946f55130f51f026ff846d" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_1656d5c4058a57331d5001c407" ON "rule_change_logs" ("actor", "creation_date") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_c067885c7e7db4809a530a6327" ON "rule_change_logs" ("ruleSetId", "ruleCode") `,
    );
    await queryRunner.query(
      `CREATE TABLE "project_versions" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "usr_create" character varying(100), "usr_update" character varying(100), "creation_date" TIMESTAMP NOT NULL DEFAULT now(), "update_date" TIMESTAMP NOT NULL DEFAULT now(), "active" boolean NOT NULL DEFAULT true, "versionNumber" integer NOT NULL, "inputSuperficies" json NOT NULL, "inputConsumos" json NOT NULL, "inputOpciones" json, "outputCargasPorAmbiente" json NOT NULL, "outputTotales" json NOT NULL, "outputPropuestaCircuitos" json NOT NULL, "outputWarnings" json NOT NULL DEFAULT '[]', "rulesSignature" character varying(200) NOT NULL, "note" character varying(240), "project_id" uuid, CONSTRAINT "PK_0933adf663634f5c8c335e7b5e4" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_9a5d47486f6e6d997c1fc50b5c" ON "project_versions" ("project_id", "versionNumber") `,
    );
    await queryRunner.query(
      `CREATE TABLE "projects" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "usr_create" character varying(100), "usr_update" character varying(100), "creation_date" TIMESTAMP NOT NULL DEFAULT now(), "update_date" TIMESTAMP NOT NULL DEFAULT now(), "active" boolean NOT NULL DEFAULT true, "name" character varying(255) NOT NULL, "description" text, "status" character varying(16) NOT NULL DEFAULT 'ACTIVE', "metadata" json, CONSTRAINT "PK_6271df0a7aed1d6c0691ce6ac50" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "tipos_instalaciones" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "usr_create" character varying(100), "usr_update" character varying(100), "creation_date" TIMESTAMP NOT NULL DEFAULT now(), "update_date" TIMESTAMP NOT NULL DEFAULT now(), "active" boolean NOT NULL DEFAULT true, "name" character varying(100) NOT NULL, "description" character varying(255), CONSTRAINT "PK_6b0212011dd6c80fb50d16b2687" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "tipos_ambientes" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "usr_create" character varying(100), "usr_update" character varying(100), "creation_date" TIMESTAMP NOT NULL DEFAULT now(), "update_date" TIMESTAMP NOT NULL DEFAULT now(), "active" boolean NOT NULL DEFAULT true, "name" character varying(100) NOT NULL, "description" character varying(255), "installation_type_id" uuid, CONSTRAINT "PK_7ca9bd0aaefcf30fd221bbbac27" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "tipos_artefactos" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "usr_create" character varying(100), "usr_update" character varying(100), "creation_date" TIMESTAMP NOT NULL DEFAULT now(), "update_date" TIMESTAMP NOT NULL DEFAULT now(), "active" boolean NOT NULL DEFAULT true, "name" character varying(100) NOT NULL, "description" character varying(255), "power" numeric(10,2), "voltage" numeric(10,2), "environment_type_id" uuid, CONSTRAINT "PK_1fce45f66253eb21cc6faaafff3" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "loads" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "usr_create" character varying(100), "usr_update" character varying(100), "creation_date" TIMESTAMP NOT NULL DEFAULT now(), "update_date" TIMESTAMP NOT NULL DEFAULT now(), "active" boolean NOT NULL DEFAULT true, "name" character varying(100) NOT NULL, "power" numeric(10,2) NOT NULL, "voltage" numeric(10,2) NOT NULL, "tipo_artefacto_id" uuid, CONSTRAINT "PK_c90caf6ef671c1a292bc4b4bc1b" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."jwks_keys_type_enum" AS ENUM('RSA')`,
    );
    await queryRunner.query(
      `CREATE TABLE "jwks_keys" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "usr_create" character varying(100), "usr_update" character varying(100), "creation_date" TIMESTAMP NOT NULL DEFAULT now(), "update_date" TIMESTAMP NOT NULL DEFAULT now(), "active" boolean NOT NULL DEFAULT true, "kid" character varying(255) NOT NULL, "type" "public"."jwks_keys_type_enum" NOT NULL DEFAULT 'RSA', "publicPem" text NOT NULL, "privatePem" text, "isActive" boolean NOT NULL DEFAULT false, "rotatedAt" TIMESTAMP, CONSTRAINT "UQ_e3ce852f6df1aadba3556a4a25c" UNIQUE ("kid"), CONSTRAINT "PK_f34118b5ad5b54a309e5fd0fdd2" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_9fe4a48689143c97d674ef340d" ON "jwks_keys" ("isActive") WHERE "isActive" = true`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_e3ce852f6df1aadba3556a4a25" ON "jwks_keys" ("kid") `,
    );
    await queryRunner.query(
      `CREATE TABLE "environment" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "usr_create" character varying(100), "usr_update" character varying(100), "creation_date" TIMESTAMP NOT NULL DEFAULT now(), "update_date" TIMESTAMP NOT NULL DEFAULT now(), "active" boolean NOT NULL DEFAULT true, "name" character varying(100) NOT NULL, "area" numeric(10,2) NOT NULL, "tipo_ambiente_id" uuid, CONSTRAINT "PK_f0ec97d0ac5e0e2f50f7475699f" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "sessions" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "usr_create" character varying(100), "usr_update" character varying(100), "creation_date" TIMESTAMP NOT NULL DEFAULT now(), "update_date" TIMESTAMP NOT NULL DEFAULT now(), "active" boolean NOT NULL DEFAULT true, "userId" uuid NOT NULL, "refreshHash" character varying(128) NOT NULL, "userAgent" text NOT NULL, "ip" character varying(64) NOT NULL, "expiresAt" TIMESTAMP NOT NULL, "revokedAt" TIMESTAMP, "jti" character varying(255), "rotatedFrom" uuid, "rotatedTo" uuid, CONSTRAINT "UQ_9aa6679df2de6777dc1bd127cb8" UNIQUE ("refreshHash"), CONSTRAINT "PK_3238ef96f18b355b671619111bc" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_3cd7ed03083be9f302999cb753" ON "sessions" ("rotatedTo") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_bc13278fa49c1cc2bfca60948e" ON "sessions" ("rotatedFrom") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_7e93ce66c639ed04331a60d20c" ON "sessions" ("revokedAt") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_50762206f116cd47d1c3fec396" ON "sessions" ("expiresAt") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_9aa6679df2de6777dc1bd127cb" ON "sessions" ("refreshHash") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_57de40bc620f456c7311aa3a1e" ON "sessions" ("userId") `,
    );
    await queryRunner.query(
      `ALTER TABLE "norm_rules" ADD CONSTRAINT "FK_cc17c2122dafe78d7047f085038" FOREIGN KEY ("ruleSetId") REFERENCES "rule_sets"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "project_versions" ADD CONSTRAINT "FK_f1deab56bfe3bd92fe174118519" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tipos_ambientes" ADD CONSTRAINT "FK_80e7d6c30b7cc1065431cf5c460" FOREIGN KEY ("installation_type_id") REFERENCES "tipos_instalaciones"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tipos_artefactos" ADD CONSTRAINT "FK_2b9df2d82c1ffeb45d100aeb3d0" FOREIGN KEY ("environment_type_id") REFERENCES "tipos_ambientes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "loads" ADD CONSTRAINT "FK_ac42e59b4ba20f26a1d346311fa" FOREIGN KEY ("tipo_artefacto_id") REFERENCES "tipos_artefactos"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "environment" ADD CONSTRAINT "FK_3b3cba4919eb75156cca06f407b" FOREIGN KEY ("tipo_ambiente_id") REFERENCES "tipos_ambientes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "sessions" ADD CONSTRAINT "FK_57de40bc620f456c7311aa3a1e6" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "sessions" DROP CONSTRAINT "FK_57de40bc620f456c7311aa3a1e6"`,
    );
    await queryRunner.query(
      `ALTER TABLE "environment" DROP CONSTRAINT "FK_3b3cba4919eb75156cca06f407b"`,
    );
    await queryRunner.query(
      `ALTER TABLE "loads" DROP CONSTRAINT "FK_ac42e59b4ba20f26a1d346311fa"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tipos_artefactos" DROP CONSTRAINT "FK_2b9df2d82c1ffeb45d100aeb3d0"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tipos_ambientes" DROP CONSTRAINT "FK_80e7d6c30b7cc1065431cf5c460"`,
    );
    await queryRunner.query(
      `ALTER TABLE "project_versions" DROP CONSTRAINT "FK_f1deab56bfe3bd92fe174118519"`,
    );
    await queryRunner.query(
      `ALTER TABLE "norm_rules" DROP CONSTRAINT "FK_cc17c2122dafe78d7047f085038"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_57de40bc620f456c7311aa3a1e"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_9aa6679df2de6777dc1bd127cb"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_50762206f116cd47d1c3fec396"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_7e93ce66c639ed04331a60d20c"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_bc13278fa49c1cc2bfca60948e"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_3cd7ed03083be9f302999cb753"`,
    );
    await queryRunner.query(`DROP TABLE "sessions"`);
    await queryRunner.query(`DROP TABLE "environment"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_e3ce852f6df1aadba3556a4a25"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_9fe4a48689143c97d674ef340d"`,
    );
    await queryRunner.query(`DROP TABLE "jwks_keys"`);
    await queryRunner.query(`DROP TYPE "public"."jwks_keys_type_enum"`);
    await queryRunner.query(`DROP TABLE "loads"`);
    await queryRunner.query(`DROP TABLE "tipos_artefactos"`);
    await queryRunner.query(`DROP TABLE "tipos_ambientes"`);
    await queryRunner.query(`DROP TABLE "tipos_instalaciones"`);
    await queryRunner.query(`DROP TABLE "projects"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_9a5d47486f6e6d997c1fc50b5c"`,
    );
    await queryRunner.query(`DROP TABLE "project_versions"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_c067885c7e7db4809a530a6327"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_1656d5c4058a57331d5001c407"`,
    );
    await queryRunner.query(`DROP TABLE "rule_change_logs"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_0cc73966e03f28e2bbc9588c6f"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_d6295046fbd05aa5a70283caac"`,
    );
    await queryRunner.query(`DROP TABLE "rule_sets"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_308f3d208a460415bac8f734d9"`,
    );
    await queryRunner.query(`DROP TABLE "norm_rules"`);
    await queryRunner.query(`DROP TABLE "users"`);
    await queryRunner.query(`DROP TYPE "public"."users_estado_enum"`);
    await queryRunner.query(`DROP TYPE "public"."users_role_enum"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_99e589da8f9e9326ee0d01a028"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_0ec936941eb8556fcd7a1f0eae"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_8873ff53e998ead3c10a6b213b"`,
    );
    await queryRunner.query(`DROP TABLE "audit_logs"`);
  }
}
