import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Each project belongs to the user who created it. The ones created before this have
 * no owner and stay visible to every signed-in user, instead of guessing whose they are.
 */
export class AddProjectOwner1798100000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE projects ADD COLUMN IF NOT EXISTS owner_id uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE projects ADD CONSTRAINT "FK_b1bd2fbf5d0ef67319c91acb5cf"
       FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_PROJECTS_OWNER" ON projects (owner_id)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE projects DROP COLUMN owner_id`);
  }
}
