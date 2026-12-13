import { parseDate, parsePrice } from '../domain/game.js';

const INSERT_COLUMNS = `store, external_id, title, description, store_url, image_url, original_price, sale_price, currency, starts_at, ends_at, fetched_at`;
const ROW_PLACEHOLDER = '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';
const ON_DUPLICATE_SQL = ` ON DUPLICATE KEY UPDATE
  title = VALUES(title),
  description = VALUES(description),
  store_url = VALUES(store_url),
  image_url = VALUES(image_url),
  original_price = VALUES(original_price),
  sale_price = VALUES(sale_price),
  currency = VALUES(currency),
  starts_at = VALUES(starts_at),
  ends_at = VALUES(ends_at),
  fetched_at = VALUES(fetched_at),
  updated_at = CURRENT_TIMESTAMP`;
const SELECT_COLUMNS = `id, store, external_id, title, description, store_url, image_url,
  original_price, sale_price, currency, starts_at, ends_at, fetched_at`;

/**
 * Convierte Date/cadena a DATETIME UTC (`YYYY-MM-DD HH:mm:ss`) para MariaDB.
 *
 * @param {unknown} value
 * @returns {string|null}
 */
export function formatDbDate(value) {
  const date = toDate(value);
  if (!date) {
    return null;
  }
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * Interpreta fechas de MariaDB (Date o `YYYY-MM-DD HH:mm:ss`) como UTC.
 *
 * @param {unknown} value
 * @returns {Date|null}
 */
export function toDate(value) {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : new Date(value.getTime());
  }
  return parseDate(String(value));
}

/**
 * Mapea una fila de MariaDB al modelo de dominio.
 *
 * @param {Record<string, any>} row
 * @returns {import('../domain/game.js').Game}
 */
export function mapRow(row) {
  return {
    store: row.store,
    externalId: row.external_id,
    title: row.title,
    description: row.description ?? null,
    storeUrl: row.store_url ?? null,
    imageUrl: row.image_url ?? null,
    originalPrice: parsePrice(row.original_price),
    salePrice: parsePrice(row.sale_price),
    currency: row.currency ?? null,
    startsAt: toDate(row.starts_at),
    endsAt: toDate(row.ends_at),
    fetchedAt: toDate(row.fetched_at),
  };
}

export class GamesRepository {
  /**
   * @param {{ pool: { query: Function }, chunkSize?: number }} options
   */
  constructor({ pool, chunkSize = 100 }) {
    if (!pool || typeof pool.query !== 'function') {
      throw new Error('GamesRepository requiere un pool de MariaDB válido');
    }
    if (!Number.isInteger(chunkSize) || chunkSize < 1) {
      throw new Error('chunkSize debe ser un entero mayor que cero');
    }
    this.pool = pool;
    this.chunkSize = chunkSize;
  }

  /**
   * Inserta o actualiza juegos (idempotente por tienda + id externo).
   *
   * @param {import('../domain/game.js').Game[]} games
   * @returns {Promise<number>} filas afectadas
   */
  async upsertMany(games) {
    if (!Array.isArray(games) || games.length === 0) {
      return 0;
    }

    let affectedRows = 0;
    for (let start = 0; start < games.length; start += this.chunkSize) {
      const chunk = games.slice(start, start + this.chunkSize);
      const placeholders = chunk.map(() => ROW_PLACEHOLDER).join(', ');
      const params = chunk.flatMap((game) => [
        game.store,
        game.externalId,
        game.title,
        game.description,
        game.storeUrl,
        game.imageUrl,
        game.originalPrice,
        game.salePrice,
        game.currency,
        formatDbDate(game.startsAt),
        formatDbDate(game.endsAt),
        formatDbDate(game.fetchedAt),
      ]);

      const result = await this.pool.query(
        `INSERT INTO free_games (${INSERT_COLUMNS}) VALUES ${placeholders}${ON_DUPLICATE_SQL}`,
        params,
      );
      affectedRows += Number(result?.affectedRows ?? 0);
    }

    return affectedRows;
  }

  /**
   * Devuelve los juegos guardados del más reciente al más antiguo.
   *
   * @param {{ limit: number, offset?: number, store?: string|null }} options
   * @returns {Promise<import('../domain/game.js').Game[]>}
   */
  async findGames({ limit, offset = 0, store = null }) {
    const params = [];
    let sql = `SELECT ${SELECT_COLUMNS} FROM free_games`;

    if (store) {
      sql += ' WHERE store = ?';
      params.push(store);
    }

    sql += ' ORDER BY fetched_at DESC, id DESC LIMIT ? OFFSET ?';
    params.push(limit, offset);

    const rows = await this.pool.query(sql, params);
    return (rows ?? []).map(mapRow);
  }

  /**
   * Cuenta juegos guardados, opcionalmente filtrados por tienda.
   *
   * @param {{ store?: string|null }} [options]
   * @returns {Promise<number>}
   */
  async countGames({ store = null } = {}) {
    const params = [];
    let sql = 'SELECT COUNT(*) AS total FROM free_games';

    if (store) {
      sql += ' WHERE store = ?';
      params.push(store);
    }

    const rows = await this.pool.query(sql, params);
    return Number(rows?.[0]?.total ?? 0);
  }
}
