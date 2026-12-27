import { MigrationInterface, QueryRunner } from 'typeorm';

const OLD_COLUMNS = [
  'inputSuperficies',
  'inputConsumos',
  'outputCargasPorAmbiente',
  'outputTotales',
  'outputPropuestaCircuitos',
  'outputWarnings',
  'rulesSignature',
];

/**
 * A version now stores the complete run. The versions already saved keep their own
 * columns, untouched, and those columns become optional for the new ones.
 */
export class SaveCompleteRuns1798100000001 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE project_versions
        ADD COLUMN IF NOT EXISTS input json,
        ADD COLUMN IF NOT EXISTS result json,
        ADD COLUMN IF NOT EXISTS plan_id uuid,
        ADD COLUMN IF NOT EXISTS ai_proposal json
    `);
    for (const column of OLD_COLUMNS) {
      await queryRunner.query(
        `ALTER TABLE project_versions ALTER COLUMN "${column}" DROP NOT NULL`,
      );
    }
    await queryRunner.query(`
      CREATE TABLE equipment_items (
        id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        usr_create varchar(100),
        usr_update varchar(100),
        creation_date timestamp NOT NULL DEFAULT now(),
        update_date timestamp NOT NULL DEFAULT now(),
        active boolean NOT NULL DEFAULT true,
        owner_id uuid NOT NULL
          CONSTRAINT "FK_20caf4d649b5ffe77556c21fbb2" REFERENCES users(id) ON DELETE CASCADE,
        name varchar(120) NOT NULL,
        kind varchar(20) NOT NULL,
        watts double precision NOT NULL,
        connection varchar(12) NOT NULL,
        average_watts double precision,
        hours_per_day double precision
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_EQUIPMENT_OWNER_NAME" ON equipment_items (owner_id, name)`,
    );
  }

  /** Versions saved with complete runs would lose their data, so it refuses. */
  public async down(queryRunner: QueryRunner): Promise<void> {
    const [{ count }] = await queryRunner.query(
      `SELECT count(*)::int AS count FROM project_versions WHERE input IS NOT NULL`,
    );
    if (count > 0) {
      throw new Error(`${count} versions would lose their run`);
    }
    await queryRunner.query(`DROP TABLE equipment_items`);
    await queryRunner.query(`
      ALTER TABLE project_versions
        DROP COLUMN input, DROP COLUMN result, DROP COLUMN plan_id, DROP COLUMN ai_proposal
    `);
    for (const column of OLD_COLUMNS) {
      await queryRunner.query(
        `ALTER TABLE project_versions ALTER COLUMN "${column}" SET NOT NULL`,
      );
    }
  }
}
