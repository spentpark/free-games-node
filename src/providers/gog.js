import { ProviderError } from '../lib/errors.js';
import { normalizeGame, parsePrice } from '../domain/game.js';
import { NOOP_LOGGER, dedupeGames, wrapError } from './utils.js';

/**
 * @param {string|undefined} storeLink
 * @returns {string|null}
 */
function normalizeGogUrl(storeLink) {
  if (typeof storeLink !== 'string' || storeLink.trim() === '') {
    return null;
  }
  const link = storeLink.trim();
  if (/^https?:\/\//i.test(link)) {
    return link;
  }
  if (link.startsWith('//')) {
    return `https:${link}`;
  }
  return `https://www.gog.com${link.startsWith('/') ? '' : '/'}${link}`;
}

/**
 * @param {any} product
 * @param {{ now?: Date }} [options]
 * @returns {import('../domain/game.js').Game|null}
 */
function mapProduct(product, { now } = {}) {
  const finalAmount = Number(product?.price?.finalMoney?.amount ?? NaN);
  if (!Number.isFinite(finalAmount) || finalAmount !== 0) {
    return null;
  }
  if (!product?.id || !product?.title) {
    return null;
  }

  return normalizeGame(
    {
      store: 'gog',
      externalId: String(product.id),
      title: product.title,
      description: null,
      storeUrl: normalizeGogUrl(product.storeLink),
      imageUrl: product.coverVertical ?? product.coverHorizontal ?? null,
      originalPrice: parsePrice(product.price?.baseMoney?.amount ?? '0'),
      salePrice: 0,
      currency: product.price?.finalMoney?.currency,
      startsAt: null,
      endsAt: null,
    },
    { now },
  );
}

/**
 * Convierte los productos del catálogo GOG en juegos normalizados.
 *
 * @param {any} products
 * @param {{ now?: Date }} [options]
 * @returns {import('../domain/game.js').Game[]}
 */
export function parseGogProducts(products, { now } = {}) {
  if (!Array.isArray(products)) {
    throw new ProviderError('gog', 'Catálogo GOG con formato inesperado');
  }
  return dedupeGames(products.map((product) => mapProduct(product, { now })).filter(Boolean));
}

/**
 * @param {string} endpoint
 * @param {number} page
 */
function withPage(endpoint, page) {
  const url = new URL(endpoint);
  url.searchParams.set('page', String(page));
  return url.toString();
}

/**
 * Provider de GOG (catálogo oficial de juegos etiquetados como gratuitos).
 *
 * @param {{ http: { getJson: (url: string) => Promise<any> }, endpoint: string, maxPages?: number, logger?: object }} options
 */
export function createGogProvider({ http, endpoint, maxPages = 3, logger = NOOP_LOGGER }) {
  return {
    id: 'gog',
    name: 'GOG',
    async fetchFreeGames() {
      try {
        const games = [];
        let page = 1;
        let totalPages = 1;

        do {
          const payload = await http.getJson(withPage(endpoint, page));
          if (!Array.isArray(payload?.products)) {
            throw new ProviderError('gog', 'Catálogo GOG con formato inesperado');
          }
          games.push(...parseGogProducts(payload.products));
          totalPages = Number.isInteger(payload.pages) && payload.pages > 0 ? payload.pages : 1;
          page += 1;
        } while (page <= Math.min(totalPages, maxPages));

        const unique = dedupeGames(games);
        logger.info('GOG: juegos gratuitos obtenidos', { count: unique.length });
        return unique;
      } catch (error) {
        throw wrapError('gog', 'No se pudieron obtener los juegos gratis de GOG', error);
      }
    },
  };
}

export { normalizeGogUrl };
