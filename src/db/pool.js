import mariadb from 'mariadb';

/**
 * Crea el pool de conexiones de MariaDB a partir de la configuración.
 *
 * @param {{ config: { db: { host: string, port: number, user: string, password: string, database: string, connectionLimit: number, connectTimeout?: number } }, createPool?: Function }} options
 */
export function createDatabasePool({ config, createPool = mariadb.createPool }) {
  return createPool({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database: config.db.database,
    connectionLimit: config.db.connectionLimit,
    connectTimeout: config.db.connectTimeout ?? 10000,
    charset: 'utf8mb4',
    // Devolver DATETIME como string evita ambigüedades de zona horaria:
    // la aplicación interpreta siempre las fechas de MariaDB como UTC.
    dateStrings: true,
  });
}
