/**
 * Deja la base de datos lista antes de arrancar la API en Docker:
 * - vacía: crea el esquema a partir de las entidades y da por aplicadas las
 *   migraciones existentes, que ya no lo reproducen por completo;
 * - creada así o con migraciones: aplica solo las que falten;
 * - con tablas pero sin historial de migraciones: no toca el esquema.
 */
import dataSource from '../config/typeorm.config';

async function initDatabase(): Promise<void> {
  await dataSource.initialize();
  const queryRunner = dataSource.createQueryRunner();
  try {
    if (!(await queryRunner.hasTable('users'))) {
      await dataSource.synchronize();
      await dataSource.runMigrations({ fake: true });
      console.log('Esquema creado en una base de datos vacía');
    } else if (await queryRunner.hasTable('migrations')) {
      const applied = await dataSource.runMigrations();
      console.log(`Migraciones aplicadas: ${applied.length}`);
    } else {
      console.warn(
        'La base de datos no tiene historial de migraciones; no se cambia su esquema',
      );
    }
  } finally {
    await queryRunner.release();
    await dataSource.destroy();
  }
}

initDatabase().catch((error) => {
  console.error('No se pudo preparar la base de datos:', error);
  process.exit(1);
});
