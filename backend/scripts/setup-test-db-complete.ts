/**
 * Creates the test database only with migrations, as in production, and checks that
 * they leave the schema the entities expect.
 */
import { config } from 'dotenv';
import { DataSource } from 'typeorm';
import { join } from 'path';

config({ path: '.env.test' });

async function setupTestDb(): Promise<void> {
  const dataSource = await new DataSource({
    type: 'postgres',
    host: process.env.TEST_DB_HOST || 'localhost',
    port: parseInt(process.env.TEST_DB_PORT || '5432'),
    username: process.env.TEST_DB_USERNAME || 'electridom_test',
    password: process.env.TEST_DB_PASSWORD || 'electridom_test',
    database: process.env.TEST_DB_NAME || 'electridom_test',
    entities: [join(__dirname, '..', 'src', '**', '*.entity{.ts,.js}')],
    migrations: [
      join(__dirname, '..', 'src', 'database', 'migrations', '*.{ts,js}'),
    ],
    synchronize: false,
  }).initialize();

  try {
    const applied = await dataSource.runMigrations();
    console.log(`✓ ${applied.length} migrations applied`);

    const { upQueries } = await dataSource.driver.createSchemaBuilder().log();
    if (upQueries.length) {
      throw new Error(
        `The migrations do not match the entities:\n${upQueries.map((q) => q.query).join('\n')}`,
      );
    }
    console.log('✓ The schema matches the entities');
  } finally {
    await dataSource.destroy();
  }
}

setupTestDb().catch((error) => {
  console.error('✗ Error setting up test database:', error);
  process.exit(1);
});
