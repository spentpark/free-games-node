import { normalizeGame, parsePrice } from '../domain/game.js';
import { NOOP_LOGGER, dedupeGames, decodeHtmlEntities, repairMojibake, stripHtml, wrapError } from './utils.js';
import { parseAtomFeed } from './atom.js';

/**
 * @param {string} title
 */
function stripAmazonPrefix(title) {
  return title.replace(/^Amazon Prime\s*\([^)]*\)\s*-\s*/i, '');
}

/**
 * @param {import('./atom.js').AtomEntry} entry
 * @param {{ now?: Date }} [options]
 * @returns {import('../domain/game.js').Game|null}
 */
function mapAmazonEntry(entry, { now } = {}) {
  if (!entry?.id || !entry?.title) {
    return null;
  }

  const title = repairMojibake(stripHtml(stripAmazonPrefix(entry.title)));
  if (!title) {
    return null;
  }

  const content = entry.content ?? '';
  const descriptionMatch = /Description:\s*<\/b>([\s\S]*?)<\/li>/i.exec(content);
  const image = /<img[^>]+src="([^"]+)"/i.exec(content)?.[1] ?? null;
  const priceMatch =
    /(?:Recommended price|Worth)[^:<]*:\s*(?:<\/b>)?\s*(?:[$€£]\s*)?([0-9.,]+)\s*([A-Za-z]{3})/i.exec(
      content,
    );
  const validFrom = /Offer valid from:\s*<\/b>\s*([^<]+)/i.exec(content)?.[1]?.trim() ?? null;
  const validTo = /Offer valid to:\s*<\/b>\s*([^<]+)/i.exec(content)?.[1]?.trim() ?? null;
  const contentLink = /<a\b[^>]*href="([^"]+)"/i.exec(content)?.[1] ?? null;
  const storeUrl = entry.link ?? (contentLink ? decodeHtmlEntities(contentLink) : null);
  const externalId = entry.id.split('/').filter(Boolean).pop();

  return normalizeGame(
    {
      store: 'amazon',
      externalId,
      title,
      description: descriptionMatch ? stripHtml(descriptionMatch[1]) : null,
      storeUrl,
      imageUrl: image ? decodeHtmlEntities(image) : null,
      originalPrice: priceMatch ? parsePrice(priceMatch[1]) : null,
      salePrice: 0,
      currency: priceMatch ? priceMatch[2].toUpperCase() : null,
      startsAt: validFrom,
      endsAt: validTo,
    },
    { now },
  );
}

/**
 * Convierte el feed Atom de Amazon Prime Gaming (LootScraper) en juegos.
 *
 * @param {string} xml
 * @param {{ now?: Date }} [options]
 * @returns {import('../domain/game.js').Game[]}
 */
export function parseAmazonFeed(xml, { now } = {}) {
  const { entries } = parseAtomFeed(xml);
  const games = entries.map((entry) => mapAmazonEntry(entry, { now })).filter(Boolean);
  return dedupeGames(games);
}

/**
 * Provider de Amazon Games (Prime Gaming) usando el feed comunitario de
 * LootScraper, ya que Amazon no expone una API pública sin autenticación.
 *
 * @param {{ http: { getText: (url: string) => Promise<string> }, endpoint: string, logger?: object }} options
 */
export function createAmazonProvider({ http, endpoint, logger = NOOP_LOGGER }) {
  return {
    id: 'amazon',
    name: 'Amazon Games',
    async fetchFreeGames() {
      try {
        const xml = await http.getText(endpoint);
        const games = parseAmazonFeed(xml);
        logger.info('Amazon Games: juegos Prime Gaming obtenidos', { count: games.length });
        return games;
      } catch (error) {
        throw wrapError('amazon', 'No se pudieron obtener los juegos gratis de Amazon Games', error);
      }
    },
  };
}

