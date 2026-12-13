import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createGogProvider, parseGogProducts } from '../../../src/providers/gog.js';
import { ProviderError } from '../../../src/lib/errors.js';

const fixture = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../fixtures/gog.json', import.meta.url)), 'utf8'),
);

const NOW = new Date('2026-12-13T17:00:00.000Z');

describe('parseGogProducts', () => {
  test('extrae los juegos gratis del catálogo GOG', () => {
    const games = parseGogProducts(fixture.products, { now: NOW });

    assert.equal(games.length, 4);

    const first = games[0];
    assert.equal(first.store, 'gog');
    assert.equal(first.externalId, '1940274368');
    assert.equal(first.title, 'Knytt Classic');
    assert.equal(first.salePrice, 0);
    assert.equal(first.originalPrice, 0);
    assert.equal(first.currency, 'USD');
    assert.equal(first.storeUrl, 'https://www.gog.com/en/game/knytt_classic');
    assert.match(first.imageUrl, /^https:\/\/images\.gog-statics\.com\//);
    assert.equal(first.description, null);
  });

  test('descarta productos con precio final mayor que cero', () => {
    const paid = {
      id: '99',
      title: 'De pago',
      storeLink: '/en/game/de_pago',
      coverVertical: null,
      price: {
        final: '$9.99',
        base: '$19.99',
        finalMoney: { amount: '9.99', currency: 'USD' },
        baseMoney: { amount: '19.99', currency: 'USD' },
      },
    };

    assert.deepEqual(parseGogProducts([paid]), []);
  });

  test('normaliza enlaces relativos, protocol-relative y nulos', () => {
    const makeProduct = (storeLink, id) => ({
      id,
      title: `Juego ${id}`,
      storeLink,
      price: { finalMoney: { amount: '0.00', currency: 'EUR' }, baseMoney: { amount: '0.00', currency: 'EUR' } },
    });

    const games = parseGogProducts([
      makeProduct('/en/game/relativo', '1'),
      makeProduct('//www.gog.com/en/game/protocol_relative', '2'),
      makeProduct(null, '3'),
    ]);

    assert.equal(games[0].storeUrl, 'https://www.gog.com/en/game/relativo');
    assert.equal(games[1].storeUrl, 'https://www.gog.com/en/game/protocol_relative');
    assert.equal(games[2].storeUrl, null);
    assert.equal(games[0].currency, 'EUR');
  });

  test('lanza ProviderError si la lista de productos no es un array', () => {
    assert.throws(() => parseGogProducts(null), ProviderError);
    assert.throws(() => parseGogProducts({ products: [] }), ProviderError);
  });
});

describe('createGogProvider', () => {
  function createHttp(handler) {
    return {
      getJson: async (url) => handler(url),
    };
  }

  test('pagina el catálogo hasta el límite de páginas', async () => {
    const calls = [];
    const provider = createGogProvider({
      http: createHttp((url) => {
        calls.push(url);
        const page = Number(new URL(url).searchParams.get('page') ?? 1);
        return page === 1
          ? { pages: 2, products: fixture.products.slice(0, 2) }
          : { pages: 2, products: fixture.products.slice(2) };
      }),
      endpoint: 'https://catalog.test/v1/catalog?limit=48&tags=freegame',
      maxPages: 3,
    });

    const games = await provider.fetchFreeGames();

    assert.equal(games.length, 4);
    assert.equal(calls.length, 2);
    assert.equal(new URL(calls[1]).searchParams.get('page'), '2');
  });

  test('respeta maxPages y no pagina de más', async () => {
    let calls = 0;
    const provider = createGogProvider({
      http: createHttp(() => {
        calls += 1;
        return { pages: 5, products: fixture.products.slice(0, 1) };
      }),
      endpoint: 'https://catalog.test/v1/catalog?limit=1',
      maxPages: 1,
    });

    const games = await provider.fetchFreeGames();

    assert.equal(calls, 1);
    assert.equal(games.length, 1);
  });

  test('trata una respuesta sin campo pages como una sola página', async () => {
    const provider = createGogProvider({
      http: createHttp(() => ({ products: fixture.products })),
      endpoint: 'https://catalog.test/v1/catalog',
    });

    assert.equal((await provider.fetchFreeGames()).length, 4);
  });

  test('envuelve respuestas inválidas y errores HTTP en ProviderError', async () => {
    const invalid = createGogProvider({
      http: createHttp(() => ({ products: 'nope' })),
      endpoint: 'https://catalog.test/v1/catalog',
    });
    await assert.rejects(invalid.fetchFreeGames(), ProviderError);

    const failing = createGogProvider({
      http: createHttp(() => {
        throw new Error('timeout');
      }),
      endpoint: 'https://catalog.test/v1/catalog',
    });
    await assert.rejects(failing.fetchFreeGames(), (error) => {
      assert.ok(error instanceof ProviderError);
      assert.equal(error.provider, 'gog');
      return true;
    });
  });
});
