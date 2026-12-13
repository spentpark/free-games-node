/**
 * Utilidades de normalización de texto compartidas por los providers.
 */
import { ProviderError } from '../lib/errors.js';
import { NOOP_LOGGER } from '../logger.js';

export { NOOP_LOGGER };

/**
 * Elimina juegos duplicados conservando la primera aparición.
 *
 * @template {import('../domain/game.js').Game} T
 * @param {T[]} games
 * @returns {T[]}
 */
export function dedupeGames(games) {
  const seen = new Set();
  const unique = [];
  for (const game of games) {
    if (!seen.has(game.externalId)) {
      seen.add(game.externalId);
      unique.push(game);
    }
  }
  return unique;
}

/**
 * Garantiza que el error de un provider sea un ProviderError.
 *
 * @param {string} provider
 * @param {string} message
 * @param {unknown} error
 */
export function wrapError(provider, message, error) {
  return error instanceof ProviderError
    ? error
    : new ProviderError(provider, message, { cause: error });
}

const NAMED_ENTITIES = Object.freeze({
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  hellip: '…',
});

/**
 * Decodifica entidades HTML/XML con nombre, decimales y hexadecimales.
 *
 * @param {string} text
 */
export function decodeHtmlEntities(text) {
  if (typeof text !== 'string' || !text.includes('&')) {
    return typeof text === 'string' ? text : '';
  }

  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (entity, code) => {
    if (code.startsWith('#x') || code.startsWith('#X')) {
      const value = Number.parseInt(code.slice(2), 16);
      return Number.isFinite(value) && value >= 0 && value <= 0x10ffff
        ? String.fromCodePoint(value)
        : entity;
    }
    if (code.startsWith('#')) {
      const value = Number.parseInt(code.slice(1), 10);
      return Number.isFinite(value) && value >= 0 && value <= 0x10ffff
        ? String.fromCodePoint(value)
        : entity;
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? entity;
  });
}

/**
 * Mapa inverso de caracteres Windows-1252 a bytes, necesario para reparar el
 * mojibake UTF-8→CP1252 (`â€”` → `—`). `latin1`/`Buffer.from(..., 'latin1')`
 * no sirve porque trunca los caracteres CP1252 de 0x80 a 0x9F.
 */
const CP1252_BYTES = Object.freeze({
  '€': 0x80,
  '‚': 0x82,
  'ƒ': 0x83,
  '„': 0x84,
  '…': 0x85,
  '†': 0x86,
  '‡': 0x87,
  'ˆ': 0x88,
  '‰': 0x89,
  'Š': 0x8a,
  '‹': 0x8b,
  'Œ': 0x8c,
  'Ž': 0x8e,
  '‘': 0x91,
  '’': 0x92,
  '“': 0x93,
  '”': 0x94,
  '•': 0x95,
  '–': 0x96,
  '—': 0x97,
  '˜': 0x98,
  '™': 0x99,
  'š': 0x9a,
  '›': 0x9b,
  'œ': 0x9c,
  'ž': 0x9e,
  'Ÿ': 0x9f,
});

/**
 * @param {string} text
 * @returns {Buffer|null}
 */
function toCp1252Buffer(text) {
  const bytes = [];
  for (const character of text) {
    const code = character.codePointAt(0);
    if (code <= 0xff) {
      bytes.push(code);
    } else if (CP1252_BYTES[character] !== undefined) {
      bytes.push(CP1252_BYTES[character]);
    } else {
      return null;
    }
  }
  return Buffer.from(bytes);
}

const MOJIBAKE_HINT = /[ÃÂâ][\u0080-\u00bf€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/;

/**
 * Repara el clásico mojibake UTF-8→CP1252 (p. ej. `â€”` → `—`).
 *
 * @param {string} text
 */
export function repairMojibake(text) {
  if (typeof text !== 'string' || text === '') {
    return typeof text === 'string' ? text : '';
  }
  if (!MOJIBAKE_HINT.test(text)) {
    return text;
  }

  const bytes = toCp1252Buffer(text);
  if (!bytes) {
    return text;
  }

  const repaired = bytes.toString('utf8');
  return repaired.includes('\uFFFD') ? text : repaired;
}

/**
 * Quita etiquetas HTML, decodifica entidades y colapsa espacios.
 *
 * @param {string} html
 */
export function stripHtml(html) {
  if (typeof html !== 'string' || html === '') {
    return '';
  }
  return decodeHtmlEntities(
    html
      .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Deduce el código ISO de la moneda a partir de un texto de precio.
 *
 * @param {string|null|undefined} text
 * @returns {string|null}
 */
export function detectCurrency(text) {
  if (typeof text !== 'string') {
    return null;
  }
  if (text.includes('$')) {
    return 'USD';
  }
  if (text.includes('€')) {
    return 'EUR';
  }
  if (text.includes('£')) {
    return 'GBP';
  }
  return null;
}
