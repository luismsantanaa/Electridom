import { MigrationInterface, QueryRunner } from 'typeorm';

const NOTES = 'NEC 220.45: viviendas, iluminación más tomas';
const BY = 'MIGRATION_NEC_220_45';

/**
 * Cambia el factor fijo de iluminación (100 %) por los tramos de la tabla 220.45 del
 * NEC, y retira el de tomas para que se sumen a la iluminación (220.52).
 * Solo toca las filas originales del seed; los factores que alguien ajustó se quedan.
 */
export class UseNecLightingDemandFactors1798000000000
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    const seeded = `range_min = 0 AND range_max = 999999 AND factor = 1
      AND notes LIKE 'TODO_RIE%' AND active`;
    const lighting: unknown[] = await queryRunner.query(
      `SELECT id FROM demand_factor WHERE category = 'lighting_general' AND ${seeded}`,
    );
    if (lighting.length === 0) return;

    await queryRunner.query(
      `UPDATE demand_factor SET active = false, usr_update = $1
       WHERE category IN ('lighting_general', 'tomas_generales') AND ${seeded}`,
      [BY],
    );
    await queryRunner.query(
      `INSERT INTO demand_factor (category, range_min, range_max, factor, notes, usr_create)
       VALUES ('lighting_general', 0, 3000, 1, $1, $2),
              ('lighting_general', 3000, 120000, 0.35, $1, $2),
              ('lighting_general', 120000, 99999999, 0.25, $1, $2)`,
      [NOTES, BY],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DELETE FROM demand_factor WHERE usr_create = $1`, [
      BY,
    ]);
    await queryRunner.query(
      `UPDATE demand_factor SET active = true, usr_update = NULL WHERE usr_update = $1`,
      [BY],
    );
  }
}
