import { createHttpClient } from './lib/http-client.js';
import { createProviders } from './providers/index.js';
import { GamesRepository } from './db/games-repository.js';
import { FreeGamesService } from './services/free-games-service.js';
import { GamesQueryService } from './services/games-query-service.js';
import { DailyScheduler } from './scheduler/daily-scheduler.js';
import { createHttpServer } from './http/server.js';
import { NOOP_LOGGER } from './logger.js';

/**
 * Compone la aplicación (sin arrancar nada) para facilitar las pruebas y el
 * arranque desde `src/index.js`.
 *
 * @param {{
 *   config: ReturnType<typeof import('./config.js').loadConfig>,
 *   logger?: object,
 *   pool: { query: Function },
 *   fetchImpl?: typeof fetch,
 *   clock?: () => Date,
 *   timers?: { setTimeout: Function, clearTimeout: Function },
 * }} options
 */
export function createApp({
  config,
  logger = NOOP_LOGGER,
  pool,
  fetchImpl,
  clock = () => new Date(),
  timers,
}) {
  if (!pool || typeof pool.query !== 'function') {
    throw new Error('createApp requiere un pool de MariaDB válido');
  }

  const http = createHttpClient({
    fetchImpl,
    timeoutMs: config.http.timeoutMs,
    retries: config.http.retries,
    logger,
  });
  const providers = createProviders({ config, http, logger });
  const repository = new GamesRepository({ pool });
  const freeGamesService = new FreeGamesService({ providers, repository, logger, clock });
  const gamesQueryService = new GamesQueryService({ repository });
  const scheduler = new DailyScheduler({
    task: () => freeGamesService.refresh(),
    hour: config.schedule.hour,
    minute: config.schedule.minute,
    timeZone: config.schedule.timeZone,
    logger,
    clock,
    ...(timers ? { timers } : {}),
  });
  const server = createHttpServer({
    gamesQueryService,
    freeGamesService,
    logger,
    refreshToken: config.refreshToken,
  });

  let started = false;
  let startupRefresh = null;

  /**
   * @param {{ host?: string, port?: number }} [options]
   */
  async function start({ host = config.server.host, port = config.server.port } = {}) {
    if (started) {
      throw new Error('La aplicación ya está iniciada');
    }

    await new Promise((resolve, reject) => {
      function onError(error) {
        server.off('listening', onListening);
        reject(error);
      }
      function onListening() {
        server.off('error', onError);
        resolve();
      }
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, host);
    });

    started = true;

    if (config.schedule.enabled) {
      scheduler.start();
    }

    if (config.schedule.runOnStartup) {
      startupRefresh = freeGamesService.refresh().catch((error) => {
        logger.error('Falló el refresco de arranque', { error });
        return null;
      });
    }

    const address = server.address();
    const actualPort = typeof address === 'object' && address ? address.port : port;
    logger.info('Aplicación iniciada', {
      host,
      port: actualPort,
      providers: config.providers,
      schedule: config.schedule.enabled ? config.schedule : null,
    });

    return { host, port: actualPort };
  }

  async function stop() {
    scheduler.stop();

    if (startupRefresh) {
      await startupRefresh;
      startupRefresh = null;
    }

    if (started) {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
      started = false;
    }

    logger.info('Aplicación detenida');
  }

  return {
    config,
    http,
    providers,
    repository,
    freeGamesService,
    gamesQueryService,
    scheduler,
    server,
    start,
    stop,
    get started() {
      return started;
    },
    get startupRefresh() {
      return startupRefresh;
    },
  };
}
