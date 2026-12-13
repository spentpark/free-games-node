import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  GamesQueryService,
  DEFAULT_LIMIT,
  DEFAULT_PAGE,
} from '../../../src/services/games-query-service.js';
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
  test('usa page=1 y limit=10 por defecto y devuelve el contrato de backend-node20', async () => {
    const repository = createRepository([sample], 10);
    const service = new GamesQueryService({ repository });

    const result = await service.list();

    assert.deepEqual(result, {
      data: [sample],
      pagination: {
        currentPage: DEFAULT_PAGE,
        perPage: DEFAULT_LIMIT,
        totalRecords: 10,
        totalPages: 1,
      },
    });
    assert.deepEqual(repository.calls[0].options, { limit: 10, offset: 0, store: null });
  });

  test('acepta page y limit en formato texto y calcula el offset', async () => {
    const repository = createRepository([sample], 25);
    const service = new GamesQueryService({ repository });

    const result = await service.list({ page: '2', limit: '5', store: ' EPIC ' });

    assert.deepEqual(result.pagination, {
      currentPage: 2,
      perPage: 5,
      totalRecords: 25,
      totalPages: 5,
    });
    assert.deepEqual(repository.calls[0].options, { limit: 5, offset: 5, store: 'epic' });
    assert.deepEqual(repository.calls[1].options, { store: 'epic' });
  });

  test('valores inválidos o no numéricos caen a los defaults, como en backend-node20', async () => {
    const repository = createRepository([], 0);
    const service = new GamesQueryService({ repository });

    await service.list({ page: 'abc', limit: 'xyz' });
    assert.deepEqual(repository.calls[0].options, { limit: 10, offset: 0, store: null });

    repository.calls.length = 0;
    await service.list({ page: '0', limit: '0' });
    assert.deepEqual(repository.calls[0].options, { limit: 10, offset: 0, store: null });
  });

  test('recorta el límite al máximo configurado', async () => {
    const repository = createRepository([], 0);
    const service = new GamesQueryService({ repository, maxLimit: 100 });

    await service.list({ limit: 500 });

    assert.deepEqual(repository.calls[0].options, { limit: 100, offset: 0, store: null });
  });

  test('trata la tienda vacía como sin filtro', async () => {
    const repository = createRepository();
    const service = new GamesQueryService({ repository });

    await service.list({ store: '   ' });

    assert.equal(repository.calls[0].options.store, null);
  });

  test('rechaza tiendas desconocidas y no textuales', async () => {
    const service = new GamesQueryService({ repository: createRepository() });

    await assert.rejects(service.list({ store: 'origin' }), ValidationError);
    await assert.rejects(service.list({ store: 123 }), ValidationError);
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
