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
import { createErrorTracker } from './observability/sentry.js';
import { ensureDatabase, migrateSchema } from './db/migrate.js';
import { createDatabasePool } from './db/pool.js';
import { createApp } from './app.js';

let config;
try {
  config = loadConfig(process.env);
} catch (error) {
  console.error(`Configuración inválida: ${error.message}`);
  process.exit(1);
}

const logger = createLogger({ level: config.logLevel });
const errorTracker = createErrorTracker({ config, logger });
errorTracker.init();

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
    errorTracker.captureException(error, { source: 'shutdown-app' });
    logger.error('Error al detener la aplicación', { error });
  }

  try {
    if (pool) {
      await pool.end();
    }
  } catch (error) {
    errorTracker.captureException(error, { source: 'shutdown-pool' });
    logger.error('Error al cerrar el pool de MariaDB', { error });
  }

  errorTracker.log('info', 'free-games-node stopping', { signal });
  await errorTracker.close(2000);
  logger.info('Aplicación detenida correctamente');
}

async function main() {
  logger.info('Iniciando free-games-node', {
    nodeVersion: process.version,
    nodeEnv: config.nodeEnv,
    timeZone: config.schedule.timeZone,
    auth: config.auth.configured ? 'jwt' : 'sin-configurar',
    sentry: errorTracker.enabled ? 'enabled' : 'disabled',
  });

  if (!config.auth.configured) {
    logger.warn(
      'JWT sin configurar: define JWT_SECRET y AUTH_PASSWORD_HASH para habilitar /api/auth/login y las rutas protegidas',
    );
  }

  await ensureDatabase({
    config,
    createConnection: mariadb.createConnection,
    logger,
  });

  pool = createDatabasePool({ config });
  await migrateSchema({ pool, logger });

  app = createApp({ config, logger, pool, errorTracker });
  const { host, port } = await app.start();
  errorTracker.log('info', 'free-games-node started', {
    port,
    environment: config.nodeEnv,
  });

  logger.info('Servidor HTTP listo', {
    url: `http://${host}:${port}`,
    endpoints: [
      'GET /health',
      'POST /api/auth/login',
      'GET /api/auth/me',
      'GET /api/games',
      'POST /api/games/refresh',
    ],
    auth: config.auth.configured ? 'jwt' : 'sin-configurar',
  });

  process.once('SIGINT', () => {
    shutdown('SIGINT').catch((error) => logger.error('Fallo en el apagado', { error }));
  });
  process.once('SIGTERM', () => {
    shutdown('SIGTERM').catch((error) => logger.error('Fallo en el apagado', { error }));
  });
}

main().catch(async (error) => {
  errorTracker.captureException(error, { source: 'bootstrap' });
  logger.error('Fallo al iniciar la aplicación', { error });
  if (pool) {
    await pool.end().catch(() => {});
  }
  await errorTracker.close(2000);
  process.exitCode = 1;
});
