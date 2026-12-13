import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createSteamProvider, parseSteamGames } from '../../../src/providers/steam.js';
import { ProviderError } from '../../../src/lib/errors.js';

const fixture = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../fixtures/steam.json', import.meta.url)), 'utf8'),
);

const NOW = new Date('2026-12-13T17:00:00.000Z');

describe('parseSteamGames', () => {
  test('extrae los juegos al 100% de descuento del fixture real', () => {
    const games = parseSteamGames(fixture, { now: NOW });

    assert.equal(games.length, 2);

    const first = games[0];
    assert.equal(first.store, 'steam');
    assert.equal(first.externalId, '844890');
    assert.equal(first.title, 'World of Warships — Starter Pack: Ishizuchi');
    assert.equal(first.salePrice, 0);
    assert.equal(first.originalPrice, 24.2);
    assert.equal(first.currency, 'USD');
    assert.equal(
      first.storeUrl,
      'https://store.steampowered.com/app/844890/World_of_Warships_Starter_Pack_Ishizuchi/',
    );
    assert.match(first.imageUrl, /^https:\/\/shared\.akamai\.steamstatic\.com\//);
  });

  test('ignora filas con precio final distinto de cero', () => {
    const paidRow = `
      <a href="https://store.steampowered.com/app/999/Paid_Game/?snr=1"
         data-ds-appid="999" class="search_result_row">
        <div class="search_capsule"><img src="https://img.test/paid.jpg"></div>
        <span class="title">Paid Game</span>
        <div class="search_price_discount_combined responsive_secondrow" data-price-final="1999">
          <div class="discount_block" data-price-final="1999">
            <div class="discount_original_price">$19.99</div>
            <div class="discount_final_price">$19.99</div>
          </div>
        </div>
      </a>`;

    const games = parseSteamGames({ success: 1, results_html: paidRow }, { now: NOW });

    assert.deepEqual(games, []);
  });

  test('devuelve [] cuando no hay resultados', () => {
    assert.deepEqual(parseSteamGames({ success: 1, results_html: '' }), []);
    assert.deepEqual(parseSteamGames({ success: 1 }), []);
  });

  test('lanza ProviderError si la respuesta no es válida', () => {
    assert.throws(() => parseSteamGames({ success: 0 }), ProviderError);
    assert.throws(() => parseSteamGames(null), ProviderError);
  });

  test('recorta duplicados por appid', () => {
    const row = `
      <a href="https://store.steampowered.com/app/1/Duplicado/" data-ds-appid="1" class="search_result_row">
        <span class="title">Duplicado</span>
        <div data-price-final="0"></div>
      </a>`;
    const games = parseSteamGames({ success: 1, results_html: row + row }, { now: NOW });

    assert.equal(games.length, 1);
  });
});

describe('createSteamProvider', () => {
  test('consulta el endpoint y registra el resultado', async () => {
    const calls = [];
    const logger = { infos: [], info(message, fields) { this.infos.push({ message, fields }); } };
    const provider = createSteamProvider({
      http: {
        getJson: async (url) => {
          calls.push(url);
          return fixture;
        },
      },
      endpoint: 'https://example.test/steam',
      logger,
    });

    const games = await provider.fetchFreeGames();

    assert.equal(provider.id, 'steam');
    assert.equal(calls[0], 'https://example.test/steam');
    assert.equal(games.length, 2);
    assert.equal(logger.infos[0].fields.count, 2);
  });

  test('envuelve errores en ProviderError', async () => {
    const provider = createSteamProvider({
      http: {
        getJson: async () => {
          throw new Error('boom');
        },
      },
      endpoint: 'https://example.test/steam',
    });

    await assert.rejects(provider.fetchFreeGames(), (error) => {
      assert.ok(error instanceof ProviderError);
      assert.equal(error.provider, 'steam');
      return true;
    });
  });
});
