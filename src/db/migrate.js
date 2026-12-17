import { CREATE_TABLE_SQL, createDatabaseSql } from './schema.js';

/**
 * Crea la base de datos configurada si no existe.
 *
 * @param {{
 *   config: { db: { host: string, port: number, user: string, password: string, database: string, connectTimeout?: number } },
 *   createConnection: Function,
 *   logger?: { info: Function },
 * }} options
 */
export async function ensureDatabase({ config, createConnection, logger }) {
  const connection = await createConnection({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    connectTimeout: config.db.connectTimeout ?? 10000,
    charset: 'utf8mb4',
  });

  try {
    await connection.query(createDatabaseSql(config.db.database));
    logger?.info('Base de datos verificada', { database: config.db.database });
  } finally {
    await connection.end();
  }
}

/**
 * Crea la tabla `free_games` si no existe.
 *
 * @param {{ pool: { query: Function }, logger?: { info: Function } }} options
 */
export async function migrateSchema({ pool, logger }) {
  await pool.query(CREATE_TABLE_SQL);
  logger?.info('Esquema de MariaDB verificado', { table: 'free_games' });
}
