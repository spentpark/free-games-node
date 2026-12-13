import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { parseAtomFeed } from '../../../src/providers/atom.js';

const fixture = readFileSync(
  fileURLToPath(new URL('../../fixtures/amazon.xml', import.meta.url)),
  'utf8',
);

describe('parseAtomFeed', () => {
  test('extrae el título del feed y sus entradas', () => {
    const feed = parseAtomFeed(fixture);

    assert.equal(feed.title, 'Free Amazon Prime Games (PC)');
    assert.equal(feed.entries.length, 2);
    assert.equal(feed.entries[0].id, 'https://feed.eikowagenknecht.com/lootscraper/10961');
    assert.equal(feed.entries[0].title, 'Amazon Prime (Game, PC) - WarBreeds');
    assert.match(feed.entries[0].content, /Offer valid from/);
    assert.match(feed.entries[0].link, /luna\.amazon\.com/);
  });

  test('decodifica entidades del enlace', () => {
    const feed = parseAtomFeed(fixture);
    assert.match(feed.entries[0].link, /&ref_=SM_WarBreeds/);
  });

  test('devuelve un feed vacío para entradas no válidas', () => {
    for (const value of ['', '   ', '<html>no es atom</html>', null, undefined]) {
      const feed = parseAtomFeed(value);
      assert.equal(feed.title, null);
      assert.deepEqual(feed.entries, []);
    }
  });

  test('ignora entradas sin título o id', () => {
    const xml = `
      <feed><title>Feed</title>
        <entry><title>Sin id</title></entry>
        <entry><id>sin-titulo</id></entry>
        <entry><id>ok</id><title>Válida</title><content><![CDATA[hola]]></content></entry>
      </feed>`;

    const feed = parseAtomFeed(xml);
    assert.equal(feed.entries.length, 1);
    assert.equal(feed.entries[0].id, 'ok');
  });
});
