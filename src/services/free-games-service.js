import { gameKey, normalizeGame } from '../domain/game.js';
import { mapWithConcurrency } from '../lib/concurrency.js';
import { NOOP_LOGGER } from '../logger.js';

/**
 * Orquesta la descarga de todos los providers, la normalización, la
 * deduplicación y la persistencia en MariaDB.
 */
export class FreeGamesService {
  /**
   * @param {{
   *   providers: Array<{ id: string, fetchFreeGames: () => Promise<unknown[]> }>,
   *   repository: { upsertMany: (games: import('../domain/game.js').Game[]) => Promise<number> },
   *   logger?: object,
   *   clock?: () => Date,
   *   concurrency?: number,
   * }} options
   */
  constructor({
    providers,
    repository,
    logger = NOOP_LOGGER,
    clock = () => new Date(),
    concurrency = 4,
  }) {
    if (!Array.isArray(providers)) {
      throw new Error('FreeGamesService requiere un array de providers');
    }
    if (!repository || typeof repository.upsertMany !== 'function') {
      throw new Error('FreeGamesService requiere un repository válido');
    }
    if (!Number.isInteger(concurrency) || concurrency < 1) {
      throw new Error('concurrency debe ser un entero mayor o igual a 1');
    }

    this.providers = providers;
    this.repository = repository;
    this.logger = logger;
    this.clock = clock;
    this.concurrency = concurrency;
    this.inFlight = null;
  }

  /**
   * Ejecuta un refresco completo. Si ya hay uno en cursodevuelve la misma
   * promesa para evitar ejecuciones solapadas (arranque + scheduler).
   *
   * @returns {Promise<object>}
   */
  refresh() {
    if (this.inFlight) {
      this.logger.debug('Refresco ya en curso; se comparte la promesa existente');
      return this.inFlight;
    }

    this.inFlight = this.runRefresh().finally(() => {
      this.inFlight = null;
    });

    return this.inFlight;
  }

  /**
   * @returns {Promise<object>}
   */
  async runRefresh() {
    const startedAt = this.clock();
    this.logger.info('Iniciando refresco de juegos gratis', {
      providers: this.providers.map((provider) => provider.id),
    });

    const providerResults = await mapWithConcurrency(
      this.providers,
      this.concurrency,
      async (provider) => {
        try {
          const games = await provider.fetchFreeGames();
          if (!Array.isArray(games)) {
            throw new Error('El provider no devolvió un array de juegos');
          }
          return { provider: provider.id, ok: true, games };
        } catch (error) {
          this.logger.warn('Provider falló durante el refresco', {
            provider: provider.id,
            error: error.message,
          });
          return { provider: provider.id, ok: false, games: [], error: error.message };
        }
      },
    );

    const gamesByKey = new Map();
    let invalid = 0;
    let found = 0;

    for (const result of providerResults) {
      found += result.games.length;
      for (const rawGame of result.games) {
        try {
          const normalized = normalizeGame(rawGame, { now: startedAt });
          gamesByKey.set(gameKey(normalized), { ...normalized, fetchedAt: startedAt });
        } catch (error) {
          invalid += 1;
          this.logger.warn('Juego inválido descartado', {
            provider: result.provider,
            error: error.message,
          });
        }
      }
    }

    const games = [...gamesByKey.values()];
    let affectedRows = 0;

    if (games.length > 0) {
      try {
        affectedRows = await this.repository.upsertMany(games);
      } catch (error) {
        this.logger.error('No se pudieron guardar los juegos en MariaDB', {
          error,
          games: games.length,
        });
        throw error;
      }
    }

    const finishedAt = this.clock();
    const summary = {
      ok: true,
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      durationMs: finishedAt.getTime() - startedAt.getTime(),
      providers: providerResults.map((result) => ({
        provider: result.provider,
        ok: result.ok,
        found: result.games.length,
        ...(result.error ? { error: result.error } : {}),
      })),
      found,
      unique: games.length,
      invalid,
      saved: games.length,
      affectedRows,
    };

    this.logger.info('Refresco de juegos gratis completado', {
      found: summary.found,
      unique: summary.unique,
      invalid: summary.invalid,
      affectedRows: summary.affectedRows,
      durationMs: summary.durationMs,
    });

    return summary;
  }
}
