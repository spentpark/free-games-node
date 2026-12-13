import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { GamesQueryService } from '../../../src/services/games-query-service.js';
import { ValidationError } from '../../../src/lib/errors.js';

const NOW = new Date('2026-12-13T17:00:00.000Z');

function createRepository(items = [], total = 0) {
  const calls = [];
  return {
    calls,
    async findGames(options) {
      calls.push({ method: 'findGames', options });
      return items;
    },
    async countGames(options) {
      calls.push({ method: 'countGames', options });
      return total;
    },
  };
}

const sample = {
  store: 'epic',
  externalId: '1',
  title: 'Juego',
  description: null,
  storeUrl: null,
  imageUrl: null,
  originalPrice: null,
  salePrice: 0,
  currency: null,
  startsAt: null,
  endsAt: null,
  fetchedAt: NOW,
};

describe('GamesQueryService.list', () => {
  test('usa límite y offset por defecto y devuelve metadatos de paginación', async () => {
    const repository = createRepository([sample], 10);
    const service = new GamesQueryService({ repository });

    const result = await service.list();

    assert.equal(result.limit, 50);
    assert.equal(result.offset, 0);
    assert.equal(result.total, 10);
    assert.equal(result.hasMore, true);
    assert.deepEqual(result.items, [sample]);
    assert.deepEqual(repository.calls[0].options, { limit: 50, offset: 0, store: null });
  });

  test('acepta parámetros en formato texto', async () => {
    const repository = createRepository([sample], 1);
    const service = new GamesQueryService({ repository });

    const result = await service.list({ limit: '1', offset: '2', store: ' EPIC ' });

    assert.equal(result.limit, 1);
    assert.equal(result.offset, 2);
    assert.deepEqual(repository.calls[0].options, { limit: 1, offset: 2, store: 'epic' });
    assert.deepEqual(repository.calls[1].options, { store: 'epic' });
    assert.equal(result.hasMore, false);
  });

  test('recorta el límite al máximo configurado', async () => {
    const service = new GamesQueryService({
      repository: createRepository([], 0),
      maxLimit: 100,
      defaultLimit: 25,
    });

    const result = await service.list({ limit: 500 });

    assert.equal(result.limit, 100);
    assert.equal(result.offset, 0);
  });

  test('trata la tienda vacía como sin filtro', async () => {
    const repository = createRepository();
    const service = new GamesQueryService({ repository });

    await service.list({ store: '   ' });

    assert.equal(repository.calls[0].options.store, null);
  });

  test('rechaza límites y offsets inválidos', async () => {
    const service = new GamesQueryService({ repository: createRepository() });

    for (const limit of ['0', '-5', 'abc', '1.5', 0, -1]) {
      await assert.rejects(service.list({ limit }), ValidationError, `limit=${limit}`);
    }
    for (const offset of ['-1', 'abc', '1.5', -1]) {
      await assert.rejects(service.list({ offset }), ValidationError, `offset=${offset}`);
    }
  });

  test('rechaza tiendas desconocidas', async () => {
    const service = new GamesQueryService({ repository: createRepository() });
    await assert.rejects(service.list({ store: 'origin' }), ValidationError);
  });

  test('propaga los errores del repositorio', async () => {
    const service = new GamesQueryService({
      repository: {
        findGames: async () => {
          throw new Error('db caída');
        },
        countGames: async () => 0,
      },
    });

    await assert.rejects(service.list({}), /db caída/);
  });

  test('valida sus dependencias', () => {
    assert.throws(() => new GamesQueryService({}), /repository/i);
  });
});
