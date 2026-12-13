/**
 * Ejecuta las migraciones de MariaDB de forma manual:
 *   npm run migrate
 */
import mariadb from 'mariadb';

import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import { ensureDatabase, migrateSchema } from '../src/db/migrate.js';
import { createDatabasePool } from '../src/db/pool.js';

const config = loadConfig(process.env);
const logger = createLogger({ level: config.logLevel });
let pool = null;

try {
  await ensureDatabase({ config, createConnection: mariadb.createConnection, logger });
  pool = createDatabasePool({ config });
  await migrateSchema({ pool, logger });
  console.log(
    `✔ Base de datos "${config.db.database}" y tabla "free_games" listas en ${config.db.host}:${config.db.port}`,
  );
} catch (error) {
  logger.error('Fallo al migrar la base de datos', { error });
  process.exitCode = 1;
} finally {
  if (pool) {
    await pool.end();
  }
}
