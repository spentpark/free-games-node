import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createAmazonProvider, parseAmazonFeed } from '../../../src/providers/amazon.js';
import { ProviderError } from '../../../src/lib/errors.js';

const fixture = readFileSync(
  fileURLToPath(new URL('../../fixtures/amazon.xml', import.meta.url)),
  'utf8',
);

const NOW = new Date('2026-12-13T17:00:00.000Z');

describe('parseAmazonFeed', () => {
  test('extrae los juegos de Amazon Prime Gaming del feed real', () => {
    const games = parseAmazonFeed(fixture, { now: NOW });

    assert.equal(games.length, 2);

    const first = games[0];
    assert.equal(first.store, 'amazon');
    assert.equal(first.externalId, '10961');
    assert.equal(first.title, 'WarBreeds');
    assert.equal(first.salePrice, 0);
    assert.equal(first.originalPrice, 5.99);
    assert.equal(first.currency, 'EUR');
    assert.equal(first.startsAt.toISOString(), '2026-10-08T18:00:00.000Z');
    assert.equal(first.endsAt.toISOString(), '2027-01-08T00:00:00.000Z');
    assert.match(first.imageUrl, /^https:\/\/m\.media-amazon\.com\//);
    assert.match(first.storeUrl, /^https:\/\/luna\.amazon\.com\/claims\//);
    assert.match(first.description, /Real Time Strategy/);

    assert.equal(games[1].externalId, '10971');
    assert.equal(games[1].title, 'Caravan SandWitch');
    assert.equal(games[1].originalPrice, 24.99);
  });

  test('devuelve [] para un feed vacío o sin entradas válidas', () => {
    assert.deepEqual(parseAmazonFeed(''), []);
    assert.deepEqual(parseAmazonFeed('<feed></feed>'), []);
  });

  test('ignora entradas sin título', () => {
    const xml = `
      <feed>
        <entry><id>https://feed.test/lootscraper/1</id></entry>
        <entry><id>https://feed.test/lootscraper/2</id><title>Amazon Prime (Game) - Juego</title></entry>
      </feed>`;

    const games = parseAmazonFeed(xml, { now: NOW });
    assert.equal(games.length, 1);
    assert.equal(games[0].title, 'Juego');
  });

  test('usa un slug como id cuando la URL no tiene número final', () => {
    const xml = `
      <feed>
        <entry><id>https://feed.test/lootscraper/sin-numero</id><title>Amazon Prime (Game) - Mi Juego</title></entry>
      </feed>`;

    assert.equal(parseAmazonFeed(xml, { now: NOW })[0].externalId, 'sin-numero');
  });
});

describe('createAmazonProvider', () => {
  test('descarga el feed y devuelve los juegos normalizados', async () => {
    const calls = [];
    const logger = { infos: [], info(message, fields) { this.infos.push({ message, fields }); } };
    const provider = createAmazonProvider({
      http: {
        getText: async (url) => {
          calls.push(url);
          return fixture;
        },
      },
      endpoint: 'https://feed.test/amazon.xml',
      logger,
    });

    const games = await provider.fetchFreeGames();

    assert.equal(provider.id, 'amazon');
    assert.equal(provider.name, 'Amazon Games');
    assert.equal(calls[0], 'https://feed.test/amazon.xml');
    assert.equal(games.length, 2);
    assert.equal(logger.infos[0].fields.count, 2);
  });

  test('envuelve errores en ProviderError', async () => {
    const provider = createAmazonProvider({
      http: {
        getText: async () => {
          throw new Error('feed caído');
        },
      },
      endpoint: 'https://feed.test/amazon.xml',
    });

    await assert.rejects(provider.fetchFreeGames(), (error) => {
      assert.ok(error instanceof ProviderError);
      assert.equal(error.provider, 'amazon');
      return true;
    });
  });
});
