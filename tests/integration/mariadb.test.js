/**
 * Pruebas de integración contra un MariaDB real.
 *
 * Se saltan por defecto. Para ejecutarlas:
 *   $env:DB_INTEGRATION = '1'
 *   $env:DB_HOST = '127.0.0.1'; $env:DB_PORT = '3306'
 *   $env:DB_USER = 'root'; $env:DB_PASSWORD = ''
 *   npm run test:integration
 *
 * Usan una base de datos aislada (`game_integration`) que se elimina al final.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mariadb from 'mariadb';

import { loadConfig } from '../../src/config.js';
import { ensureDatabase, migrateSchema } from '../../src/db/migrate.js';
import { createDatabasePool } from '../../src/db/pool.js';
import { GamesRepository } from '../../src/db/games-repository.js';
import { normalizeGame } from '../../src/domain/game.js';

const enabled = process.env.DB_INTEGRATION === '1';
const suite = enabled ? describe : describe.skip;

const TEST_DB = 'game_integration';
const logger = { info() {}, warn() {}, error() {} };
const BASE_TIME = new Date('2026-01-01T10:00:00.000Z');

function makeGame(overrides = {}) {
  return normalizeGame(
    {
      store: 'epic',
      externalId: 'epic-1',
      title: 'Juego de integración',
      description: 'Descripción',
      storeUrl: 'https://store.test/juego',
      imageUrl: 'https://img.test/juego.jpg',
      originalPrice: 39.99,
      salePrice: 0,
      currency: 'USD',
      startsAt: '2026-01-01T00:00:00Z',
      endsAt: '2026-01-31T00:00:00Z',
      ...overrides,
    },
    { now: BASE_TIME },
  );
}

suite('integración con MariaDB', () => {
  let config;
  let pool;

  before(async () => {
    config = loadConfig({
      ...process.env,
      DB_NAME: TEST_DB,
      DB_INTEGRATION: '1',
    });

    await ensureDatabase({
      config,
      createConnection: mariadb.createConnection,
      logger,
    });
    pool = createDatabasePool({ config });
    await migrateSchema({ pool, logger });
    await pool.query('DELETE FROM free_games');
  });

  after(async () => {
    if (pool) {
      await pool.query('DELETE FROM free_games');
      await pool.end();
    }
    const connection = await mariadb.createConnection({
      host: config.db.host,
      port: config.db.port,
      user: config.db.user,
      password: config.db.password,
    });
    await connection.query(`DROP DATABASE IF EXISTS \`${TEST_DB}\``);
    await connection.end();
  });

  test('crea la tabla con los índices y restricciones esperados', async () => {
    const rows = await pool.query('SHOW INDEX FROM free_games');
    const indexes = new Set(rows.map((row) => row.Key_name));

    assert.ok(indexes.has('PRIMARY'));
    assert.ok(indexes.has('uq_free_games_store_external'));
    assert.ok(indexes.has('idx_free_games_fetched_at'));
  });

  test('inserta, actualiza idempotentemente y lista del más reciente al más antiguo', async () => {
    const repository = new GamesRepository({ pool });
    const older = makeGame({ externalId: 'epic-old', title: 'Viejo' });
    const newer = makeGame({
      externalId: 'epic-new',
      title: 'Nuevo',
      fetchedAt: new Date('2026-01-02T10:00:00.000Z'),
    });

    await repository.upsertMany([older, newer]);
    assert.equal(await repository.countGames({}), 2);

    const ordered = await repository.findGames({ limit: 10, offset: 0 });
    assert.deepEqual(
      ordered.map((game) => game.title),
      ['Nuevo', 'Viejo'],
    );
    assert.equal(ordered[0].fetchedAt.toISOString(), '2026-01-02T10:00:00.000Z');

    await repository.upsertMany([
      makeGame({
        externalId: 'epic-old',
        title: 'Viejo actualizado',
        fetchedAt: new Date('2026-01-03T10:00:00.000Z'),
      }),
    ]);

    assert.equal(await repository.countGames({}), 2);
    const refreshed = await repository.findGames({ limit: 10, offset: 0 });
    assert.equal(refreshed[0].title, 'Viejo actualizado');
  });

  test('filtra por tienda y pagina', async () => {
    const repository = new GamesRepository({ pool });
    await repository.upsertMany([
      makeGame({
        store: 'gog',
        externalId: 'gog-1',
        title: 'GOG gratis',
        fetchedAt: new Date('2026-01-04T10:00:00.000Z'),
      }),
    ]);

    const gogOnly = await repository.findGames({ limit: 10, offset: 0, store: 'gog' });
    assert.equal(gogOnly.length, 1);
    assert.equal(gogOnly[0].store, 'gog');
    assert.equal(await repository.countGames({ store: 'gog' }), 1);

    const firstPage = await repository.findGames({ limit: 1, offset: 0 });
    assert.equal(firstPage.length, 1);
    const secondPage = await repository.findGames({ limit: 1, offset: 1 });
    assert.equal(secondPage.length, 1);
    assert.notEqual(firstPage[0].externalId, secondPage[0].externalId);
  });
});
