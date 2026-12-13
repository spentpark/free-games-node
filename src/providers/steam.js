import { ProviderError } from '../lib/errors.js';
import { normalizeGame, parsePrice } from '../domain/game.js';
import {
  NOOP_LOGGER,
  decodeHtmlEntities,
  dedupeGames,
  detectCurrency,
  repairMojibake,
  stripHtml,
  wrapError,
} from './utils.js';

const APP_MARKER = '<a href="https://store.steampowered.com/app/';

/**
 * @param {string} row
 */
function parseSteamRow(row) {
  const externalId = /data-ds-appid="(\d+)"/.exec(row)?.[1];
  const rawTitle = /<span class="title">([\s\S]*?)<\/span>/.exec(row)?.[1];
  const priceFinal = /data-price-final="(\d+)"/.exec(row)?.[1];
  if (!externalId || !rawTitle || priceFinal !== '0') {
    return null;
  }

  const title = repairMojibake(stripHtml(rawTitle));
  if (!title) {
    return null;
  }

  const href = /<a href="([^"]+)"/.exec(row)?.[1];
  const image = /<img[^>]+src="([^"]+)"/.exec(row)?.[1];
  const originalText = /<div class="discount_original_price">([^<]+)<\/div>/.exec(row)?.[1] ?? null;
  const expectedOriginal = parsePrice(originalText);

  return {
    store: 'steam',
    externalId,
    title,
    description: null,
    storeUrl: href
      ? decodeHtmlEntities(href.split('?')[0])
      : `https://store.steampowered.com/app/${externalId}`,
    imageUrl: image ? decodeHtmlEntities(image) : null,
    originalPrice: expectedOriginal,
    salePrice: 0,
    currency: detectCurrency(originalText),
    startsAt: null,
    endsAt: null,
  };
}

/**
 * Parsea la respuesta de búsqueda JSON de Steam (`infinite=1`).
 *
 * @param {any} payload
 * @param {{ now?: Date }} [options]
 * @returns {import('../domain/game.js').Game[]}
 */
export function parseSteamGames(payload, { now } = {}) {
  if (!payload || payload.success !== 1) {
    throw new ProviderError('steam', 'Respuesta de Steam con formato inesperado');
  }

  const html = typeof payload.results_html === 'string' ? payload.results_html : '';
  const rows = html
    .split(APP_MARKER)
    .slice(1)
    .map((fragment) => `${APP_MARKER}${fragment}`);

  const games = [];
  for (const row of rows) {
    const parsed = parseSteamRow(row);
    if (parsed) {
      games.push(normalizeGame(parsed, { now }));
    }
  }

  return dedupeGames(games);
}

/**
 * Provider de Steam.
 *
 * @param {{ http: { getJson: (url: string) => Promise<any> }, endpoint: string, logger?: object }} options
 */
export function createSteamProvider({ http, endpoint, logger = NOOP_LOGGER }) {
  return {
    id: 'steam',
    name: 'Steam',
    async fetchFreeGames() {
      try {
        const payload = await http.getJson(endpoint);
        const games = parseSteamGames(payload);
        logger.info('Steam: ofertas gratuitas obtenidas', { count: games.length });
        return games;
      } catch (error) {
        throw wrapError('steam', 'No se pudieron obtener los juegos gratis de Steam', error);
      }
    },
  };
}
