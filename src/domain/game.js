import { ValidationError } from '../lib/errors.js';

/** Nombres legibles de las tiendas soportadas. */
export const STORES = Object.freeze({
  epic: 'Epic Games Store',
  steam: 'Steam',
  gog: 'GOG',
  ubisoft: 'Ubisoft Store',
  microsoft: 'Microsoft Store',
  playstation: 'PlayStation Store',
  nintendo: 'Nintendo Store',
  amazon: 'Amazon Games',
});

export const STORE_IDS = Object.freeze(Object.keys(STORES));

export const TITLE_MAX_LENGTH = 512;
export const DESCRIPTION_MAX_LENGTH = 5000;

/**
 * @typedef {object} Game
 * @property {string} store
 * @property {string} externalId
 * @property {string} title
 * @property {string|null} description
 * @property {string|null} storeUrl
 * @property {string|null} imageUrl
 * @property {number|null} originalPrice
 * @property {number|null} salePrice
 * @property {string|null} currency
 * @property {Date|null} startsAt
 * @property {Date|null} endsAt
 * @property {Date} fetchedAt
 */

/**
 * Convierte un precio heterogéneo (número, `"$39.99"`, `"Free"`) a número.
 *
 * @param {unknown} value
 * @returns {number|null}
 */
export function parsePrice(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? value : null;
  }
  if (typeof value !== 'string') {
    return null;
  }

  const text = value.trim();
  if (!text) {
    return null;
  }
  if (/^(free|gratis|gratuito|free to play)$/i.test(text)) {
    return 0;
  }
  if (/^(n\/?a|na|tbd|unknown|-)$/i.test(text)) {
    return null;
  }

  const cleaned = text.replace(/,/g, '').replace(/[^\d.-]/g, '');
  const parsed = Number.parseFloat(cleaned);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * Normaliza fechas ISO, epoch y fechas de MariaDB (`YYYY-MM-DD HH:mm:ss`) a
 * objetos Date en UTC.
 *
 * @param {unknown} value
 * @returns {Date|null}
 */
export function parseDate(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : new Date(value.getTime());
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return null;
    }
    const fromEpoch = new Date(value);
    return Number.isNaN(fromEpoch.getTime()) ? null : fromEpoch;
  }
  if (typeof value !== 'string') {
    return null;
  }

  const text = value.trim();
  if (!text) {
    return null;
  }

  let normalized = text;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    normalized = `${text}T00:00:00.000Z`;
  } else {
    const sqlDateTime = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})(:\d{2})?$/.exec(text);
    if (sqlDateTime) {
      normalized = `${sqlDateTime[1]}T${sqlDateTime[2]}${sqlDateTime[3] ?? ':00'}.000Z`;
    }
  }

  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * @param {unknown} value
 * @returns {string|null}
 */
function nullableTrim(value) {
  if (value === null || value === undefined) {
    return null;
  }
  const text = String(value).trim();
  return text === '' ? null : text;
}

/**
 * @param {unknown} value
 * @returns {string|null}
 */
function nullableTrimSlice(value, maxLength) {
  const text = nullableTrim(value);
  return text === null ? null : text.slice(0, maxLength);
}

/**
 * @param {unknown} value
 * @returns {string|null}
 */
function normalizeCurrency(value) {
  const text = nullableTrim(value);
  if (text === null) {
    return null;
  }
  const currency = text.toUpperCase();
  return /^[A-Z]{3}$/.test(currency) ? currency : null;
}

/**
 * Normaliza y valida el modelo de un juego gratis.
 *
 * @param {Record<string, unknown>} raw
 * @param {{ now?: Date }} [options]
 * @returns {Game}
 */
export function normalizeGame(raw, { now = new Date() } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ValidationError('game', 'El juego debe ser un objeto');
  }

  const store = String(raw.store ?? '').trim().toLowerCase();
  if (!STORE_IDS.includes(store)) {
    throw new ValidationError('store', `Tienda desconocida: ${store || '(vacía)'}`);
  }

  const externalId = nullableTrim(raw.externalId);
  if (externalId === null) {
    throw new ValidationError('externalId', 'externalId es obligatorio');
  }

  const title = nullableTrim(raw.title);
  if (title === null) {
    throw new ValidationError('title', 'title es obligatorio');
  }

  const nowDate =
    now instanceof Date && !Number.isNaN(now.getTime()) ? now : (parseDate(now) ?? new Date());

  return {
    store,
    externalId: externalId.slice(0, 191),
    title: title.slice(0, TITLE_MAX_LENGTH),
    description: nullableTrimSlice(raw.description, DESCRIPTION_MAX_LENGTH),
    storeUrl: nullableTrim(raw.storeUrl),
    imageUrl: nullableTrim(raw.imageUrl),
    originalPrice: parsePrice(raw.originalPrice),
    salePrice: parsePrice(raw.salePrice),
    currency: normalizeCurrency(raw.currency),
    startsAt: parseDate(raw.startsAt),
    endsAt: parseDate(raw.endsAt),
    fetchedAt: parseDate(raw.fetchedAt) ?? nowDate,
  };
}

/**
 * Clave única lógica de un juego (tienda + id externo).
 *
 * @param {Pick<Game, 'store'|'externalId'>} game
 */
export function gameKey(game) {
  return `${game.store}:${game.externalId}`;
}

/**
 * Serializa un juego para la API HTTP.
 *
 * @param {Game} game
 */
export function serializeGame(game) {
  return {
    store: game.store,
    storeName: STORES[game.store] ?? game.store,
    externalId: game.externalId,
    title: game.title,
    description: game.description,
    storeUrl: game.storeUrl,
    imageUrl: game.imageUrl,
    originalPrice: game.originalPrice,
    salePrice: game.salePrice,
    currency: game.currency,
    startsAt: game.startsAt ? game.startsAt.toISOString() : null,
    endsAt: game.endsAt ? game.endsAt.toISOString() : null,
    fetchedAt: game.fetchedAt.toISOString(),
  };
}
