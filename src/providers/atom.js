import { decodeHtmlEntities, repairMojibake, stripHtml } from './utils.js';

/**
 * @param {string} xml
 * @param {string} tag
 * @returns {string|null}
 */
function tagText(xml, tag) {
  const match = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(xml);
  return match ? match[1] : null;
}

/**
 * @typedef {object} AtomEntry
 * @property {string} id
 * @property {string} title
 * @property {string} content
 * @property {string|null} link
 */

/**
 * @param {string} body
 * @returns {AtomEntry|null}
 */
function parseEntry(body) {
  const id = tagText(body, 'id');
  const rawTitle = tagText(body, 'title');
  if (!id || !rawTitle) {
    return null;
  }

  const content = /<content\b[^>]*>([\s\S]*?)<\/content>/i.exec(body)?.[1] ?? '';
  const rawLink = /<link\b[^>]*\bhref="([^"]+)"/i.exec(body)?.[1] ?? null;

  return {
    id: id.trim(),
    title: repairMojibake(stripHtml(rawTitle)),
    content,
    link: rawLink ? decodeHtmlEntities(rawLink) : null,
  };
}

/**
 * Parser mínimo de feeds Atom (usado para el feed de Amazon Prime Gaming de
 * LootScraper).
 *
 * @param {string} xml
 * @returns {{ title: string|null, entries: AtomEntry[] }}
 */
export function parseAtomFeed(xml) {
  if (typeof xml !== 'string' || xml.trim() === '') {
    return { title: null, entries: [] };
  }

  const firstEntryIndex = xml.search(/<entry\b/i);
  const head = firstEntryIndex >= 0 ? xml.slice(0, firstEntryIndex) : xml;
  const rawFeedTitle = tagText(head, 'title');
  const title = rawFeedTitle ? repairMojibake(stripHtml(rawFeedTitle)) : null;

  const entries = [];
  for (const match of xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)) {
    const entry = parseEntry(match[1]);
    if (entry) {
      entries.push(entry);
    }
  }

  return { title, entries };
}
