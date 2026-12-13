import { ProviderError } from '../lib/errors.js';
import { normalizeGame } from '../domain/game.js';
import { NOOP_LOGGER, dedupeGames, wrapError } from './utils.js';

/**
 * Extrae la lista de precios promocionales de un elemento del catálogo de Epic.
 *
 * @param {Record<string, any>} element
 */
function epicOffers(element) {
  const current = element?.promotions?.promotionalOffers?.[0]?.promotionalOffers ?? [];
  const upcoming = element?.promotions?.upcomingPromotionalOffers?.[0]?.promotionalOffers ?? [];
  return [...current, ...upcoming].filter(
    (offer) => offer?.discountSetting?.discountPercentage === 0,
  );
}

const IMAGE_PRIORITY = ['OfferImageWide', 'DieselStoreFrontWide', 'OfferImageTall', 'Thumbnail'];

/**
 * @param {Record<string, any>} element
 */
function pickImage(element) {
  const images = Array.isArray(element?.keyImages) ? element.keyImages : [];
  for (const type of IMAGE_PRIORITY) {
    const image = images.find((candidate) => candidate?.type === type && candidate?.url);
    if (image) {
      return image.url;
    }
  }
  return null;
}

/**
 * @param {string|null|undefined} slug
 * @param {string|null|undefined} urlSlug
 */
function epicStoreUrl(slug, urlSlug) {
  const validSlug =
    typeof slug === 'string' && slug !== '' && slug !== '[]' ? slug : urlSlug;
  return validSlug
    ? `https://store.epicgames.com/en-US/p/${validSlug}`
    : 'https://store.epicgames.com/en-US/free-games';
}

/**
 * Parsea la respuesta de `freeGamesPromotions` de Epic Games Store.
 *
 * @param {any} payload
 * @param {{ now?: Date }} [options]
 * @returns {import('../domain/game.js').Game[]}
 */
export function parseEpicGames(payload, { now } = {}) {
  const elements = payload?.data?.Catalog?.searchStore?.elements;
  if (!Array.isArray(elements)) {
    throw new ProviderError('epic', 'Respuesta de Epic Games Store con formato inesperado');
  }

  const games = [];
  for (const element of elements) {
    const offers = epicOffers(element);
    if (offers.length === 0) {
      continue;
    }

    const offer = offers[0];
    const totalPrice = element?.price?.totalPrice ?? {};
    const originalPrice = Number(totalPrice.originalPrice ?? 0) / 100;
    const salePrice = Number(totalPrice.discountPrice ?? 0) / 100;
    if (salePrice !== 0) {
      continue;
    }

    if (!element?.id || !element?.title) {
      continue;
    }

    games.push(
      normalizeGame(
        {
          store: 'epic',
          externalId: element.id,
          title: element.title,
          description: element.description,
          storeUrl: epicStoreUrl(element.productSlug, element.urlSlug),
          imageUrl: pickImage(element),
          originalPrice,
          salePrice,
          currency: totalPrice.currencyCode,
          startsAt: offer.startDate,
          endsAt: offer.endDate,
        },
        { now },
      ),
    );
  }

  return dedupeGames(games);
}

/**
 * Provider de Epic Games Store.
 *
 * @param {{ http: { getJson: (url: string) => Promise<any> }, endpoint: string, logger?: object }} options
 */
export function createEpicProvider({ http, endpoint, logger = NOOP_LOGGER }) {
  return {
    id: 'epic',
    name: 'Epic Games Store',
    async fetchFreeGames() {
      try {
        const payload = await http.getJson(endpoint);
        const games = parseEpicGames(payload);
        logger.info('Epic Games Store: ofertas obtenidas', { count: games.length });
        return games;
      } catch (error) {
        throw wrapError(
          'epic',
          'No se pudieron obtener los juegos gratis de Epic Games Store',
          error,
        );
      }
    },
  };
}


