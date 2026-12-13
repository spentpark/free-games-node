/**
 * Punto de entrada de la aplicación.
 *
 * 1. Carga y valida la configuración.
 * 2. Crea la base de datos `game` y la tabla `free_games` si no existen.
 * 3. Arranca el servidor HTTP.
 * 4. Programa el refresco diario a las 13:00 (zona configurable).
 * 5. Ejecuta un refresco inmediato al levantar la aplicación.
 */
import mariadb from 'mariadb';

import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { ensureDatabase, migrateSchema } from './db/migrate.js';
import { createDatabasePool } from './db/pool.js';
import { createApp } from './app.js';

const config = loadConfig(process.env);
const logger = createLogger({ level: config.logLevel });

let pool = null;
let app = null;
let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  logger.info('Deteniendo la aplicación', { signal });

  try {
    if (app) {
      await app.stop();
    }
  } catch (error) {
    logger.error('Error al detener la aplicación', { error });
  }

  try {
    if (pool) {
      await pool.end();
    }
  } catch (error) {
    logger.error('Error al cerrar el pool de MariaDB', { error });
  }

  logger.info('Aplicación detenida correctamente');
}

async function main() {
  logger.info('Iniciando free-games-node', {
    nodeVersion: process.version,
    nodeEnv: config.nodeEnv,
    timeZone: config.schedule.timeZone,
  });

  await ensureDatabase({
    config,
    createConnection: mariadb.createConnection,
    logger,
  });

  pool = createDatabasePool({ config });
  await migrateSchema({ pool, logger });

  app = createApp({ config, logger, pool });
  const { host, port } = await app.start();

  logger.info('Servidor HTTP listo', {
    url: `http://${host}:${port}`,
    endpoints: ['GET /health', 'GET /api/games', 'POST /api/games/refresh'],
  });

  process.once('SIGINT', () => {
    shutdown('SIGINT').catch((error) => logger.error('Fallo en el apagado', { error }));
  });
  process.once('SIGTERM', () => {
    shutdown('SIGTERM').catch((error) => logger.error('Fallo en el apagado', { error }));
  });
}

main().catch(async (error) => {
  logger.error('Fallo al iniciar la aplicación', { error });
  if (pool) {
    await pool.end().catch(() => {});
  }
  process.exitCode = 1;
});
