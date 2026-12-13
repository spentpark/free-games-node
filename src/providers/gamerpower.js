import { STORES, normalizeGame, parsePrice } from '../domain/game.js';
import { ProviderError } from '../lib/errors.js';
import { NOOP_LOGGER, dedupeGames, detectCurrency, wrapError } from './utils.js';

/**
 * @param {string} baseUrl
 * @param {string} platform
 */
function giveawaysUrl(baseUrl, platform) {
  const base = baseUrl.replace(/\/+$/, '');
  return `${base}/api/giveaways?platform=${encodeURIComponent(platform)}&type=game`;
}

/**
 * Convierte un giveaway de GamerPower en un juego normalizado.
 *
 * @param {any} item
 * @param {string} store
 * @param {{ now?: Date }} [options]
 * @returns {import('../domain/game.js').Game|null}
 */
export function mapGamerPowerGiveaway(item, store, { now } = {}) {
  if (!item || item.id === undefined || item.id === null || !item.title) {
    return null;
  }

  return normalizeGame(
    {
      store,
      externalId: String(item.id),
      title: item.title,
      description: item.description,
      storeUrl: item.open_giveaway_url ?? item.open_giveaway ?? item.gamerpower_url ?? null,
      imageUrl: item.image ?? item.thumbnail ?? null,
      originalPrice: parsePrice(item.worth),
      salePrice: 0,
      currency: detectCurrency(item.worth),
      startsAt: item.published_date,
      endsAt: item.end_date,
    },
    { now },
  );
}

/**
 * Provider genérico basado en la API pública de GamerPower.
 *
 * @param {{
 *   store: string,
 *   platforms: string[],
 *   http: { getJson: (url: string) => Promise<any> },
 *   baseUrl: string,
 *   logger?: object,
 * }} options
 */
export function createGamerPowerProvider({ store, platforms, http, baseUrl, logger = NOOP_LOGGER }) {
  return {
    id: store,
    name: STORES[store] ?? store,
    async fetchFreeGames() {
      try {
        const games = [];
        for (const platform of platforms) {
          const payload = await http.getJson(giveawaysUrl(baseUrl, platform));
          if (Array.isArray(payload)) {
            for (const item of payload) {
              const game = mapGamerPowerGiveaway(item, store);
              if (game) {
                games.push(game);
              }
            }
          } else if (!payload || payload.status !== 0) {
            throw new ProviderError(store, 'GamerPower devolvió una respuesta inesperada');
          }
        }

        const unique = dedupeGames(games);
        logger.info(`${STORES[store]}: giveaways obtenidos`, { count: unique.length });
        return unique;
      } catch (error) {
        throw wrapError(store, `No se pudieron obtener los juegos gratis de ${STORES[store]}`, error);
      }
    },
  };
}

/**
 * @param {{ http: object, baseUrl: string, logger?: object }} options
 */
export function createPlayStationProvider({ http, baseUrl, logger }) {
  return createGamerPowerProvider({
    store: 'playstation',
    platforms: ['ps4', 'ps5'],
    http,
    baseUrl,
    logger,
  });
}

/**
 * @param {{ http: object, baseUrl: string, logger?: object }} options
 */
export function createNintendoProvider({ http, baseUrl, logger }) {
  return createGamerPowerProvider({
    store: 'nintendo',
    platforms: ['switch'],
    http,
    baseUrl,
    logger,
  });
}
