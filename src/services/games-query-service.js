import { STORE_IDS } from '../domain/game.js';
import { ValidationError } from '../lib/errors.js';
import { buildPaginatedResult } from './pagination.js';

export const DEFAULT_PAGE = 1;
export const DEFAULT_LIMIT = 10;
export const MAX_LIMIT = 200;

/**
 * Parseo laxo de paginación, igual que `backend-node20`: valores ausentes o no
 * numéricos caen al default. Se acota el límite para proteger la base de datos.
 *
 * @param {unknown} value
 * @param {number} fallback
 */
function parsePositiveInteger(value, fallback) {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }
  const parsed = Number.parseInt(String(value), 10);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : fallback;
}

/**
 * Servicio de consulta de juegos guardados (del más reciente al más antiguo).
 *
 * Devuelve el mismo contrato de paginación que `backend-node20`:
 * `{ data, pagination: { currentPage, perPage, totalRecords, totalPages } }`.
 */
export class GamesQueryService {
  /**
   * @param {{
   *   repository: {
   *     findGames: (options: { limit: number, offset: number, store: string|null }) => Promise<import('../domain/game.js').Game[]>,
   *     countGames: (options: { store: string|null }) => Promise<number>,
   *   },
   *   maxLimit?: number,
   * }} options
   */
  constructor({ repository, maxLimit = MAX_LIMIT }) {
    if (
      !repository ||
      typeof repository.findGames !== 'function' ||
      typeof repository.countGames !== 'function'
    ) {
      throw new Error('GamesQueryService requiere un repository válido');
    }
    this.repository = repository;
    this.maxLimit = maxLimit;
  }

  /**
   * @param {{ page?: unknown, limit?: unknown, store?: unknown }} [query]
   */
  async list({ page, limit, store } = {}) {
    const currentPage = parsePositiveInteger(page, DEFAULT_PAGE);
    const perPage = Math.min(parsePositiveInteger(limit, DEFAULT_LIMIT), this.maxLimit);
    const parsedStore = this.parseStore(store);
    const offset = (currentPage - 1) * perPage;

    const [items, total] = await Promise.all([
      this.repository.findGames({ limit: perPage, offset, store: parsedStore }),
      this.repository.countGames({ store: parsedStore }),
    ]);

    return buildPaginatedResult(items, total, currentPage, perPage);
  }

  /**
   * @param {unknown} store
   * @returns {string|null}
   */
  parseStore(store) {
    if (store === undefined || store === null) {
      return null;
    }
    if (typeof store !== 'string') {
      throw new ValidationError('store', 'store debe ser una tienda válida');
    }

    const normalized = store.trim().toLowerCase();
    if (normalized === '') {
      return null;
    }
    if (!STORE_IDS.includes(normalized)) {
      throw new ValidationError('store', `Tienda desconocida: ${normalized}`);
    }
    return normalized;
  }
}
