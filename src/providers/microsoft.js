import { ProviderError } from '../lib/errors.js';
import { normalizeGame } from '../domain/game.js';
import { NOOP_LOGGER, dedupeGames, wrapError } from './utils.js';

const IMAGE_PRIORITY = ['Poster', 'BoxArt', 'logo', 'tile'];

/**
 * @param {any} card
 * @returns {string|null}
 */
function pickImage(card) {
  const images = Array.isArray(card?.Images) ? card.Images : [];
  for (const type of IMAGE_PRIORITY) {
    const image = images.find((candidate) => candidate?.ImageType === type && candidate?.Url);
    if (image) {
      return image.Url;
    }
  }
  return null;
}

/**
 * Parsea la búsqueda de la Microsoft Store (API pública storeedgefd).
 *
 * @param {any} payload
 * @param {{ now?: Date }} [options]
 * @returns {import('../domain/game.js').Game[]}
 */
export function parseMicrosoftGames(payload, { now } = {}) {
  const results = payload?.Payload?.SearchResults;
  if (!Array.isArray(results)) {
    throw new ProviderError('microsoft', 'Respuesta de Microsoft Store con formato inesperado');
  }

  const games = [];
  for (const card of results) {
    if (card?.ProductFamilyName !== 'Games' || Number(card?.Price) !== 0) {
      continue;
    }
    if (!card.ProductId || !card.Title) {
      continue;
    }

    games.push(
      normalizeGame(
        {
          store: 'microsoft',
          externalId: card.ProductId,
          title: card.Title,
          description: card.LongDescription,
          storeUrl: `https://apps.microsoft.com/detail/${card.ProductId}`,
          imageUrl: pickImage(card),
          originalPrice: null,
          salePrice: 0,
          currency: null,
          startsAt: null,
          endsAt: null,
        },
        { now },
      ),
    );
  }

  return dedupeGames(games);
}

/**
 * Provider de Microsoft Store.
 *
 * @param {{ http: { getJson: (url: string) => Promise<any> }, endpoint: string, logger?: object }} options
 */
export function createMicrosoftProvider({ http, endpoint, logger = NOOP_LOGGER }) {
  return {
    id: 'microsoft',
    name: 'Microsoft Store',
    async fetchFreeGames() {
      try {
        const payload = await http.getJson(endpoint);
        const games = parseMicrosoftGames(payload);
        logger.info('Microsoft Store: juegos gratuitos obtenidos', { count: games.length });
        return games;
      } catch (error) {
        throw wrapError(
          'microsoft',
          'No se pudieron obtener los juegos gratis de Microsoft Store',
          error,
        );
      }
    },
  };
}
