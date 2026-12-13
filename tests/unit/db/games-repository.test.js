import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  GamesRepository,
  formatDbDate,
  mapRow,
  toDate,
} from '../../../src/db/games-repository.js';
import { normalizeGame } from '../../../src/domain/game.js';

const NOW = new Date('2026-12-13T17:00:00.000Z');

function game(overrides = {}) {
  return normalizeGame(
    {
      store: 'epic',
      externalId: 'epic-1',
      title: 'Juego',
      description: 'Descripción',
      storeUrl: 'https://store.test/juego',
      imageUrl: 'https://img.test/juego.jpg',
      originalPrice: 39.99,
      salePrice: 0,
      currency: 'USD',
      startsAt: '2026-12-10T16:00:00Z',
      endsAt: '2026-12-17T16:00:00Z',
      ...overrides,
    },
    { now: NOW },
  );
}

function createFakePool(results = []) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      return results.shift() ?? { affectedRows: 0 };
    },
  };
}

describe('formatDbDate', () => {
  test('convierte fechas a DATETIME UTC de MariaDB', () => {
    assert.equal(formatDbDate(new Date('2026-01-02T03:04:05.999Z')), '2026-01-02 03:04:05');
    assert.equal(formatDbDate('2026-01-02 03:04:05'), '2026-01-02 03:04:05');
    assert.equal(formatDbDate(null), null);
    assert.equal(formatDbDate('no-es-fecha'), null);
  });
});

describe('toDate', () => {
  test('interpreta Date y cadenas de MariaDB como UTC', () => {
    assert.equal(toDate(new Date('2026-01-01T00:00:00Z')).toISOString(), '2026-01-01T00:00:00.000Z');
    assert.equal(toDate('2026-01-01 12:30:00').toISOString(), '2026-01-01T12:30:00.000Z');
  });
});

describe('mapRow', () => {
  test('mapea una fila de MariaDB al modelo de dominio', () => {
    const mapped = mapRow({
      id: '7',
      store: 'epic',
      external_id: 'epic-1',
      title: 'Juego',
      description: null,
      store_url: 'https://store.test/juego',
      image_url: null,
      original_price: '39.99',
      sale_price: '0.00',
      currency: 'USD',
      starts_at: '2026-12-10 16:00:00',
      ends_at: null,
      fetched_at: '2026-12-13 17:00:00',
    });

    assert.deepEqual(mapped, {
      store: 'epic',
      externalId: 'epic-1',
      title: 'Juego',
      description: null,
      storeUrl: 'https://store.test/juego',
      imageUrl: null,
      originalPrice: 39.99,
      salePrice: 0,
      currency: 'USD',
      startsAt: new Date('2026-12-10T16:00:00.000Z'),
      endsAt: null,
      fetchedAt: new Date('2026-12-13T17:00:00.000Z'),
    });
  });
});

describe('GamesRepository.upsertMany', () => {
  test('no consulta la base si no hay juegos', async () => {
    const pool = createFakePool();
    const repository = new GamesRepository({ pool });

    assert.equal(await repository.upsertMany([]), 0);
    assert.equal(pool.calls.length, 0);
  });

  test('inserta en lotes y mapea los parámetros', async () => {
    const pool = createFakePool([{ affectedRows: 2 }, { affectedRows: 1 }]);
    const repository = new GamesRepository({ pool, chunkSize: 2 });
    const games = [
      game({ externalId: 'a' }),
      game({ externalId: 'b' }),
      game({ externalId: 'c' }),
    ];

    const affected = await repository.upsertMany(games);

    assert.equal(affected, 3);
    assert.equal(pool.calls.length, 2);
    assert.match(pool.calls[0].sql, /INSERT INTO free_games/);
    assert.match(pool.calls[0].sql, /ON DUPLICATE KEY UPDATE/);
    assert.equal(pool.calls[0].params.length, 24);
    assert.deepEqual(pool.calls[0].params.slice(0, 12), [
      'epic',
      'a',
      'Juego',
      'Descripción',
      'https://store.test/juego',
      'https://img.test/juego.jpg',
      39.99,
      0,
      'USD',
      '2026-12-10 16:00:00',
      '2026-12-17 16:00:00',
      '2026-12-13 17:00:00',
    ]);
    assert.equal(pool.calls[1].params.length, 12);
  });

  test('propaga los errores de la base de datos', async () => {
    const repository = new GamesRepository({
      pool: {
        query: async () => {
          throw new Error('conexión perdida');
        },
      },
    });

    await assert.rejects(repository.upsertMany([game()]), /conexión perdida/);
  });
});

describe('GamesRepository.findGames', () => {
  test('ordena del más reciente al más antiguo con paginación', async () => {
    const pool = createFakePool([
      [
        {
          id: 2,
          store: 'gog',
          external_id: 'g2',
          title: 'Nuevo',
          description: null,
          store_url: null,
          image_url: null,
          original_price: null,
          sale_price: '0.00',
          currency: null,
          starts_at: null,
          ends_at: null,
          fetched_at: '2026-12-13 18:00:00',
        },
        {
          id: 1,
          store: 'gog',
          external_id: 'g1',
          title: 'Viejo',
          description: null,
          store_url: null,
          image_url: null,
          original_price: null,
          sale_price: '0.00',
          currency: null,
          starts_at: null,
          ends_at: null,
          fetched_at: '2026-12-12 18:00:00',
        },
      ],
    ]);
    const repository = new GamesRepository({ pool });

    const games = await repository.findGames({ limit: 10, offset: 0 });

    assert.equal(games.length, 2);
    assert.equal(games[0].title, 'Nuevo');
    assert.match(pool.calls[0].sql, /ORDER BY fetched_at DESC, id DESC/);
    assert.match(pool.calls[0].sql, /LIMIT \? OFFSET \?/);
    assert.deepEqual(pool.calls[0].params, [10, 0]);
  });

  test('filtra por tienda cuando se indica', async () => {
    const pool = createFakePool([[]]);
    const repository = new GamesRepository({ pool });

    await repository.findGames({ limit: 5, offset: 10, store: 'steam' });

    assert.match(pool.calls[0].sql, /WHERE store = \?/);
    assert.deepEqual(pool.calls[0].params, ['steam', 5, 10]);
  });
});

describe('GamesRepository.countGames', () => {
  test('devuelve el total sin filtro', async () => {
    const pool = createFakePool([[{ total: '42' }]]);
    const repository = new GamesRepository({ pool });

    assert.equal(await repository.countGames({}), 42);
    assert.match(pool.calls[0].sql, /COUNT\(\*\)/);
    assert.deepEqual(pool.calls[0].params, []);
  });

  test('devuelve el total filtrado por tienda', async () => {
    const pool = createFakePool([[{ total: 3 }]]);
    const repository = new GamesRepository({ pool });

    assert.equal(await repository.countGames({ store: 'gog' }), 3);
    assert.match(pool.calls[0].sql, /WHERE store = \?/);
    assert.deepEqual(pool.calls[0].params, ['gog']);
  });

  test('devuelve 0 cuando no hay filas', async () => {
    const repository = new GamesRepository({ pool: createFakePool([[]]) });
    assert.equal(await repository.countGames({}), 0);
  });
});

describe('GamesRepository validación', () => {
  test('exige un pool', () => {
    assert.throws(() => new GamesRepository({}), /pool/i);
  });
});
