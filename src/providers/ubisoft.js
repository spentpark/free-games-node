import { ProviderError } from '../lib/errors.js';
import { normalizeGame } from '../domain/game.js';
import { NOOP_LOGGER, dedupeGames, wrapError } from './utils.js';

/**
 * @param {string} html
 * @returns {Array<{ start: number, end: number }>}
 */
function findProductTiles(html) {
  const matches = [...html.matchAll(/class="product-tile[^"]*"/g)];
  const starts = matches
    .map((match) => html.lastIndexOf('<div', match.index))
    .filter((index) => index >= 0);
  return starts.map((start, index) => ({ start, end: starts[index + 1] ?? html.length }));
}

/**
 * @param {string} tile
 * @param {{ now?: Date }} [options]
 * @returns {import('../domain/game.js').Game|null}
 */
function mapTile(tile, { now } = {}) {
  const productMatch = /var product\s*=\s*(\{[\s\S]*?\});/.exec(tile);
  if (!productMatch) {
    return null;
  }

  let product;
  try {
    product = JSON.parse(productMatch[1]);
  } catch {
    return null;
  }
  if (!product || typeof product !== 'object') {
    return null;
  }

  const salePrice = Number(product.unit_sale_price ?? product.unit_price ?? NaN);
  if (!Number.isFinite(salePrice) || salePrice !== 0) {
    return null;
  }

  const title = product.brand || product.name;
  if (!product.id || !title) {
    return null;
  }

  const startsAt = /data-freeofferstartdate="([^"]*)"/.exec(tile)?.[1] ?? null;
  const endsAt = /data-freeofferenddate="([^"]*)"/.exec(tile)?.[1] ?? null;

  return normalizeGame(
    {
      store: 'ubisoft',
      externalId: String(product.id),
      title,
      description: product.genre ?? null,
      storeUrl: product.url ?? null,
      imageUrl: product.image_url ?? null,
      originalPrice: product.unit_price,
      salePrice: 0,
      currency: product.currency,
      startsAt,
      endsAt,
    },
    { now },
  );
}

/**
 * Parsea la página "Free Offers" de Ubisoft Store (variante `format=ajax`).
 *
 * @param {string} html
 * @param {{ now?: Date }} [options]
 * @returns {import('../domain/game.js').Game[]}
 */
export function parseUbisoftGames(html, { now } = {}) {
  if (typeof html !== 'string') {
    throw new ProviderError('ubisoft', 'HTML de Ubisoft Store con formato inesperado');
  }

  const games = findProductTiles(html)
    .map((tile) => mapTile(html.slice(tile.start, tile.end), { now }))
    .filter(Boolean);

  return dedupeGames(games);
}

/**
 * Provider de Ubisoft Store.
 *
 * @param {{ http: { getText: (url: string) => Promise<string> }, endpoint: string, logger?: object }} options
 */
export function createUbisoftProvider({ http, endpoint, logger = NOOP_LOGGER }) {
  return {
    id: 'ubisoft',
    name: 'Ubisoft Store',
    async fetchFreeGames() {
      try {
        const html = await http.getText(endpoint);
        const games = parseUbisoftGames(html);
        logger.info('Ubisoft Store: juegos gratuitos obtenidos', { count: games.length });
        return games;
      } catch (error) {
        throw wrapError('ubisoft', 'No se pudieron obtener los juegos gratis de Ubisoft Store', error);
      }
    },
  };
}
