import { STORE_IDS } from '../domain/game.js';
import { ValidationError } from '../lib/errors.js';

/**
 * @param {unknown} value
 * @param {string} field
 * @param {{ fallback: number, min: number, max?: number, clamp?: boolean }} options
 */
function parseInteger(value, field, { fallback, min, max = Number.MAX_SAFE_INTEGER, clamp = false }) {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }

  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < min) {
    throw new ValidationError(field, `${field} debe ser un entero mayor o igual a ${min}`);
  }
  if (clamp && parsed > max) {
    return max;
  }
  if (parsed > max) {
    throw new ValidationError(field, `${field} debe ser menor o igual a ${max}`);
  }
  return parsed;
}

/**
 * Servicio de consulta de juegos guardados (del más reciente al más antiguo).
 */
export class GamesQueryService {
  /**
   * @param {{
   *   repository: {
   *     findGames: (options: { limit: number, offset: number, store: string|null }) => Promise<import('../domain/game.js').Game[]>,
   *     countGames: (options: { store: string|null }) => Promise<number>,
   *   },
   *   defaultLimit?: number,
   *   maxLimit?: number,
   * }} options
   */
  constructor({ repository, defaultLimit = 50, maxLimit = 200 }) {
    if (
      !repository ||
      typeof repository.findGames !== 'function' ||
      typeof repository.countGames !== 'function'
    ) {
      throw new Error('GamesQueryService requiere un repository válido');
    }
    this.repository = repository;
    this.defaultLimit = defaultLimit;
    this.maxLimit = maxLimit;
  }

  /**
   * @param {{ limit?: unknown, offset?: unknown, store?: unknown }} [query]
   */
  async list({ limit, offset, store } = {}) {
    const parsedLimit = parseInteger(limit, 'limit', {
      fallback: this.defaultLimit,
      min: 1,
      max: this.maxLimit,
      clamp: true,
    });
    const parsedOffset = parseInteger(offset, 'offset', { fallback: 0, min: 0 });
    const parsedStore = this.parseStore(store);

    const [items, total] = await Promise.all([
      this.repository.findGames({ limit: parsedLimit, offset: parsedOffset, store: parsedStore }),
      this.repository.countGames({ store: parsedStore }),
    ]);

    const games = items ?? [];

    return {
      items: games,
      total,
      limit: parsedLimit,
      offset: parsedOffset,
      hasMore: parsedOffset + games.length < total,
    };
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
