import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createEpicProvider, parseEpicGames } from '../../../src/providers/epic.js';
import { ProviderError } from '../../../src/lib/errors.js';

const fixture = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../fixtures/epic.json', import.meta.url)),
    'utf8',
  ),
);

const NOW = new Date('2026-12-13T17:00:00.000Z');

describe('parseEpicGames', () => {
  test('extrae las ofertas gratis actuales y futuras del fixture real', () => {
    const games = parseEpicGames(fixture, { now: NOW });

    assert.equal(games.length, 2);

    const skull = games.find((game) => game.title === 'Skull and Bones Deluxe Edition');
    assert.ok(skull);
    assert.equal(skull.store, 'epic');
    assert.equal(skull.externalId, '641526672f1141f68b0c0d2ae293e523');
    assert.equal(skull.salePrice, 0);
    assert.equal(skull.originalPrice, 0);
    assert.equal(skull.currency, 'USD');
    assert.equal(skull.startsAt.toISOString(), '2026-12-10T16:00:00.000Z');
    assert.equal(skull.endsAt.toISOString(), '2026-12-17T16:00:00.000Z');
    assert.match(skull.storeUrl, /^https:\/\/store\.epicgames\.com\/en-US\/p\//);
    assert.match(skull.imageUrl, /^https:\/\//);

    const mystery = games.find((game) => game.title === 'Mystery Game 2 - Holiday Sale 2026');
    assert.ok(mystery);
    assert.equal(mystery.startsAt.toISOString(), '2026-12-17T16:00:00.000Z');
    assert.equal(mystery.endsAt.toISOString(), '2026-12-18T16:00:00.000Z');
    assert.match(mystery.storeUrl, /holidaysale-mysterygame2-2026/);
  });

  test('ignora elementos sin promoción al 100% o con precio distinto de cero', () => {
    const payload = {
      data: {
        Catalog: {
          searchStore: {
            elements: [
              {
                id: 'sin-promo',
                title: 'Sin promoción',
                price: { totalPrice: { discountPrice: 0, originalPrice: 0, currencyCode: 'USD' } },
                promotions: { promotionalOffers: [], upcomingPromotionalOffers: [] },
              },
              {
                id: 'con-descuento',
                title: 'Solo 50%',
                price: { totalPrice: { discountPrice: 1999, originalPrice: 3999, currencyCode: 'USD' } },
                promotions: {
                  promotionalOffers: [
                    { promotionalOffers: [{ startDate: '2026-01-01T00:00:00Z', endDate: '2026-01-02T00:00:00Z', discountSetting: { discountPercentage: 50 } }] },
                  ],
                },
              },
              {
                id: 'gratis',
                title: 'Gratis de verdad',
                price: { totalPrice: { discountPrice: 0, originalPrice: 3999, currencyCode: 'USD' } },
                promotions: {
                  promotionalOffers: [
                    { promotionalOffers: [{ startDate: '2026-01-01T00:00:00Z', endDate: '2026-01-02T00:00:00Z', discountSetting: { discountPercentage: 0 } }] },
                  ],
                },
              },
            ],
          },
        },
      },
    };

    const games = parseEpicGames(payload);

    assert.equal(games.length, 1);
    assert.equal(games[0].title, 'Gratis de verdad');
    assert.equal(games[0].originalPrice, 39.99);
    assert.equal(games[0].salePrice, 0);
  });

  test('recorta duplicados por id externo', () => {
    const element = {
      id: 'duplicado',
      title: 'Duplicado',
      productSlug: 'duplicado',
      price: { totalPrice: { discountPrice: 0, originalPrice: 0, currencyCode: 'USD' } },
      promotions: {
        promotionalOffers: [
          { promotionalOffers: [{ startDate: '2026-01-01T00:00:00Z', endDate: '2026-01-02T00:00:00Z', discountSetting: { discountPercentage: 0 } }] },
        ],
      },
    };
    const payload = { data: { Catalog: { searchStore: { elements: [element, element] } } } };

    assert.equal(parseEpicGames(payload).length, 1);
  });

  test('usa la URL genérica cuando no hay slug', () => {
    const payload = {
      data: {
        Catalog: {
          searchStore: {
            elements: [
              {
                id: 'sin-slug',
                title: 'Sin slug',
                price: { totalPrice: { discountPrice: 0, originalPrice: 0, currencyCode: 'USD' } },
                promotions: {
                  promotionalOffers: [
                    { promotionalOffers: [{ discountSetting: { discountPercentage: 0 } }] },
                  ],
                },
              },
            ],
          },
        },
      },
    };

    assert.equal(parseEpicGames(payload)[0].storeUrl, 'https://store.epicgames.com/en-US/free-games');
  });

  test('lanza ProviderError con un payload inesperado', () => {
    assert.throws(() => parseEpicGames({ data: {} }), ProviderError);
    assert.throws(() => parseEpicGames(null), ProviderError);
  });
});

describe('createEpicProvider', () => {
  test('consulta el endpoint y devuelve los juegos normalizados', async () => {
    const calls = [];
    const logger = { infos: [], info(message, fields) { this.infos.push({ message, fields }); } };
    const provider = createEpicProvider({
      http: {
        getJson: async (url) => {
          calls.push(url);
          return fixture;
        },
      },
      endpoint: 'https://example.test/epic',
      logger,
    });

    const games = await provider.fetchFreeGames();

    assert.equal(provider.id, 'epic');
    assert.equal(calls.length, 1);
    assert.equal(calls[0], 'https://example.test/epic');
    assert.equal(games.length, 2);
    assert.equal(logger.infos.length, 1);
    assert.equal(logger.infos[0].fields.count, 2);
  });

  test('envuelve errores HTTP en ProviderError', async () => {
    const provider = createEpicProvider({
      http: {
        getJson: async () => {
          throw new Error('HTTP 500');
        },
      },
      endpoint: 'https://example.test/epic',
    });

    await assert.rejects(provider.fetchFreeGames(), (error) => {
      assert.ok(error instanceof ProviderError);
      assert.equal(error.provider, 'epic');
      assert.match(error.message, /Epic/i);
      return true;
    });
  });
});
