import { MigrationInterface, QueryRunner } from 'typeorm';

/** Prices each user gives to the materials of the bill. */
export class AddMaterialPrices1798400000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE material_prices (
        id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        usr_create varchar(100),
        usr_update varchar(100),
        creation_date timestamp NOT NULL DEFAULT now(),
        update_date timestamp NOT NULL DEFAULT now(),
        active boolean NOT NULL DEFAULT true,
        owner_id uuid NOT NULL
          CONSTRAINT "FK_MATERIAL_PRICE_OWNER" REFERENCES users(id) ON DELETE CASCADE,
        code varchar(60) NOT NULL,
        price double precision NOT NULL
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_MATERIAL_PRICE_OWNER_CODE" ON material_prices (owner_id, code)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE material_prices`);
  }
}
