import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  createGamerPowerProvider,
  createNintendoProvider,
  createPlayStationProvider,
  mapGamerPowerGiveaway,
} from '../../../src/providers/gamerpower.js';
import { ProviderError } from '../../../src/lib/errors.js';

const fixture = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../fixtures/gamerpower.json', import.meta.url)),
    'utf8',
  ),
);

const NOW = new Date('2026-12-13T17:00:00.000Z');

describe('mapGamerPowerGiveaway', () => {
  test('normaliza un giveaway de GamerPower', () => {
    const game = mapGamerPowerGiveaway(fixture[0], 'playstation', { now: NOW });

    assert.equal(game.store, 'playstation');
    assert.equal(game.externalId, '3864');
    assert.equal(game.title, 'The Sims 4: Free Maker Packs');
    assert.equal(game.salePrice, 0);
    assert.equal(game.originalPrice, null);
    assert.equal(game.storeUrl, 'https://www.gamerpower.com/open/the-sims-4-free-maker-packs');
    assert.match(game.imageUrl, /^https:\/\/www\.gamerpower\.com\//);
    assert.equal(game.startsAt.toISOString(), '2026-11-28T14:36:03.000Z');
    assert.equal(game.endsAt.toISOString(), '2026-12-14T23:59:00.000Z');
  });

  test('extrae precio y moneda cuando el worth es monetario', () => {
    const game = mapGamerPowerGiveaway(
      { id: 1, title: 'Juego', worth: '$39.99', status: 'Active' },
      'nintendo',
      { now: NOW },
    );

    assert.equal(game.originalPrice, 39.99);
    assert.equal(game.currency, 'USD');
    assert.equal(game.startsAt, null);
    assert.equal(game.endsAt, null);
  });

  test('devuelve null para entradas incompletas', () => {
    assert.equal(mapGamerPowerGiveaway(null, 'playstation'), null);
    assert.equal(mapGamerPowerGiveaway({ id: 2 }, 'playstation'), null);
    assert.equal(mapGamerPowerGiveaway({ title: 'Sin id' }, 'playstation'), null);
  });
});

describe('createGamerPowerProvider', () => {
  test('consulta las plataformas indicadas y deduplica resultados', async () => {
    const calls = [];
    const logger = { infos: [], info(message, fields) { this.infos.push({ message, fields }); } };
    const provider = createGamerPowerProvider({
      store: 'playstation',
      platforms: ['ps4', 'ps5'],
      baseUrl: 'https://gp.test/',
      http: {
        getJson: async (url) => {
          calls.push(url);
          return fixture;
        },
      },
      logger,
    });

    const games = await provider.fetchFreeGames();

    assert.equal(provider.id, 'playstation');
    assert.equal(games.length, 3);
    assert.equal(calls.length, 2);
    assert.ok(calls[0].includes('platform=ps4'));
    assert.ok(calls[1].includes('platform=ps5'));
    assert.ok(calls.every((url) => url.includes('type=game')));
    assert.equal(logger.infos[0].fields.count, 3);
  });

  test('trata el estado "sin giveaways" como lista vacía', async () => {
    const provider = createNintendoProvider({
      baseUrl: 'https://gp.test',
      http: {
        getJson: async () => ({ status: 0, status_message: 'No active giveaways available' }),
      },
    });

    assert.deepEqual(await provider.fetchFreeGames(), []);
  });

  test('lanza ProviderError ante una respuesta inesperada', async () => {
    const provider = createPlayStationProvider({
      baseUrl: 'https://gp.test',
      http: {
        getJson: async () => ({ raro: true }),
      },
    });

    await assert.rejects(provider.fetchFreeGames(), (error) => {
      assert.ok(error instanceof ProviderError);
      assert.equal(error.provider, 'playstation');
      return true;
    });
  });

  test('envuelve errores HTTP en ProviderError', async () => {
    const provider = createNintendoProvider({
      baseUrl: 'https://gp.test',
      http: {
        getJson: async () => {
          throw new Error('HTTP 503');
        },
      },
    });

    await assert.rejects(provider.fetchFreeGames(), (error) => {
      assert.ok(error instanceof ProviderError);
      assert.equal(error.provider, 'nintendo');
      return true;
    });
  });

  test('los providers de PlayStation y Nintendo exponen sus nombres', () => {
    const http = { getJson: async () => [] };
    assert.equal(createPlayStationProvider({ baseUrl: 'https://gp.test', http }).name, 'PlayStation Store');
    assert.equal(createNintendoProvider({ baseUrl: 'https://gp.test', http }).name, 'Nintendo Store');
  });
});
