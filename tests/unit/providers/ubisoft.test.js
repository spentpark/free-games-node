import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createUbisoftProvider, parseUbisoftGames } from '../../../src/providers/ubisoft.js';
import { ProviderError } from '../../../src/lib/errors.js';

const fixture = readFileSync(
  fileURLToPath(new URL('../../fixtures/ubisoft.html', import.meta.url)),
  'utf8',
);

const NOW = new Date('2026-12-13T17:00:00.000Z');

describe('parseUbisoftGames', () => {
  test('extrae los productos gratuitos del fixture real', () => {
    const games = parseUbisoftGames(fixture, { now: NOW });

    assert.equal(games.length, 3);

    const first = games[0];
    assert.equal(first.store, 'ubisoft');
    assert.equal(first.externalId, '5cf15f4f39798c0870c076e7');
    assert.equal(first.title, 'Roller Champions');
    assert.equal(first.salePrice, 0);
    assert.equal(first.originalPrice, 0);
    assert.equal(first.currency, 'USD');
    assert.equal(
      first.storeUrl,
      'https://store.ubisoft.com/us/roller-champions/5cf15f4f39798c0870c076e7.html?lang=en_US',
    );
    assert.match(first.imageUrl, /5cf15f4f39798c0870c076e7\.jpg/);
    assert.equal(first.startsAt.toISOString(), '2019-06-10T21:15:00.000Z');
    assert.equal(first.endsAt.toISOString(), '2030-05-24T13:00:00.000Z');
    assert.match(first.description, /Sport/);
  });

  test('descarta productos cuyo precio de venta no es cero', () => {
    const html = `
      <div class="product-tile card">
        <div class="product-availability-label" data-freeofferstartdate="Mon Jun 10 21:15:00 GMT 2019"></div>
        <script>
          var product =
            {"id":"pago","url":"https://store.ubi.com/pago","brand":"Juego de pago","genre":"Action","image_url":"https://img.test/pago.jpg","currency":"USD","unit_price":19.99,"unit_sale_price":9.99};
        </script>
      </div>`;

    assert.deepEqual(parseUbisoftGames(html), []);
  });

  test('ignora tiles sin el objeto product o con JSON roto', () => {
    const html = `
      <div class="product-tile card"></div>
      <div class="product-tile card">
        <script>var product = {"id": "roto", ;</script>
      </div>`;

    assert.deepEqual(parseUbisoftGames(html), []);
  });

  test('devuelve [] si no hay product tiles', () => {
    assert.deepEqual(parseUbisoftGames('<html></html>'), []);
  });

  test('lanza ProviderError si el HTML no es un string', () => {
    assert.throws(() => parseUbisoftGames(null), ProviderError);
  });
});

describe('createUbisoftProvider', () => {
  test('consulta el endpoint y devuelve los juegos', async () => {
    const calls = [];
    const logger = { infos: [], info(message, fields) { this.infos.push({ message, fields }); } };
    const provider = createUbisoftProvider({
      http: {
        getText: async (url) => {
          calls.push(url);
          return fixture;
        },
      },
      endpoint: 'https://example.test/ubisoft',
      logger,
    });

    const games = await provider.fetchFreeGames();

    assert.equal(provider.id, 'ubisoft');
    assert.equal(calls[0], 'https://example.test/ubisoft');
    assert.equal(games.length, 3);
    assert.equal(logger.infos[0].fields.count, 3);
  });

  test('envuelve errores en ProviderError', async () => {
    const provider = createUbisoftProvider({
      http: {
        getText: async () => {
          throw new Error('HTTP 502');
        },
      },
      endpoint: 'https://example.test/ubisoft',
    });

    await assert.rejects(provider.fetchFreeGames(), (error) => {
      assert.ok(error instanceof ProviderError);
      assert.equal(error.provider, 'ubisoft');
      return true;
    });
  });
});
