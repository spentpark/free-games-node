import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createMicrosoftProvider, parseMicrosoftGames } from '../../../src/providers/microsoft.js';
import { ProviderError } from '../../../src/lib/errors.js';

const fixture = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../fixtures/microsoft.json', import.meta.url)),
    'utf8',
  ),
);

const NOW = new Date('2026-12-13T17:00:00.000Z');

describe('parseMicrosoftGames', () => {
  test('extrae los juegos gratis de la Microsoft Store', () => {
    const games = parseMicrosoftGames(fixture, { now: NOW });

    assert.equal(games.length, 6);

    const first = games[0];
    assert.equal(first.store, 'microsoft');
    assert.equal(first.externalId, '9WZDNCRFJ26J');
    assert.equal(first.title, 'Asphalt 8: Airborne');
    assert.equal(first.salePrice, 0);
    assert.equal(first.originalPrice, null);
    assert.equal(first.storeUrl, 'https://apps.microsoft.com/detail/9WZDNCRFJ26J');
    assert.match(first.imageUrl, /store-images\.s-microsoft\.com/);
    assert.match(first.description, /LEAVE GRAVITY IN THE DUST/);
  });

  test('descarta apps que no son juegos, de pago, sin id o duplicadas', () => {
    const payload = {
      Payload: {
        SearchResults: [
          { ProductId: 'pago', Title: 'Juego de pago', ProductFamilyName: 'Games', Price: 9.99, Images: [] },
          { ProductId: 'app', Title: 'Una app', ProductFamilyName: 'Apps', Price: 0, Images: [] },
          { Title: 'Sin id', ProductFamilyName: 'Games', Price: 0, Images: [] },
          {
            ProductId: 'bueno',
            Title: 'Bueno',
            ProductFamilyName: 'Games',
            Price: 0,
            LongDescription: 'desc',
            Images: [{ ImageType: 'BoxArt', Url: 'https://img.test/box.jpg' }],
          },
          {
            ProductId: 'bueno',
            Title: 'Bueno duplicado',
            ProductFamilyName: 'Games',
            Price: 0,
            Images: [],
          },
        ],
      },
    };

    const games = parseMicrosoftGames(payload, { now: NOW });

    assert.equal(games.length, 1);
    assert.equal(games[0].externalId, 'bueno');
    assert.equal(games[0].imageUrl, 'https://img.test/box.jpg');
  });

  test('lanza ProviderError con una respuesta inesperada', () => {
    assert.throws(() => parseMicrosoftGames({}), ProviderError);
    assert.throws(() => parseMicrosoftGames(null), ProviderError);
  });
});

describe('createMicrosoftProvider', () => {
  test('consulta el endpoint y registra el resultado', async () => {
    const calls = [];
    const logger = { infos: [], info(message, fields) { this.infos.push({ message, fields }); } };
    const provider = createMicrosoftProvider({
      http: {
        getJson: async (url) => {
          calls.push(url);
          return fixture;
        },
      },
      endpoint: 'https://example.test/microsoft',
      logger,
    });

    const games = await provider.fetchFreeGames();

    assert.equal(provider.id, 'microsoft');
    assert.equal(calls[0], 'https://example.test/microsoft');
    assert.equal(games.length, 6);
    assert.equal(logger.infos[0].fields.count, 6);
  });

  test('envuelve errores en ProviderError', async () => {
    const provider = createMicrosoftProvider({
      http: {
        getJson: async () => {
          throw new Error('boom');
        },
      },
      endpoint: 'https://example.test/microsoft',
    });

    await assert.rejects(provider.fetchFreeGames(), (error) => {
      assert.ok(error instanceof ProviderError);
      assert.equal(error.provider, 'microsoft');
      return true;
    });
  });
});
