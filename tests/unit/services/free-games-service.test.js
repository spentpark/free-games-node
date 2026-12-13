import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { FreeGamesService } from '../../../src/services/free-games-service.js';
import { normalizeGame } from '../../../src/domain/game.js';

const NOW = new Date('2026-12-13T17:00:00.000Z');

function createLoggerSpy() {
  return {
    infos: [],
    warns: [],
    errors: [],
    info(message, fields) {
      this.infos.push({ message, fields });
    },
    warn(message, fields) {
      this.warns.push({ message, fields });
    },
    error(message, fields) {
      this.errors.push({ message, fields });
    },
  };
}

function epicGame(overrides = {}) {
  return normalizeGame(
    {
      store: 'epic',
      externalId: 'epic-1',
      title: 'Juego de Epic',
      salePrice: 0,
      ...overrides,
    },
    { now: NOW },
  );
}

function steamGame(overrides = {}) {
  return normalizeGame(
    {
      store: 'steam',
      externalId: '111',
      title: 'Juego de Steam',
      salePrice: 0,
      ...overrides,
    },
    { now: NOW },
  );
}

function createProvider(id, result) {
  return {
    id,
    name: id,
    async fetchFreeGames() {
      if (result instanceof Error) {
        throw result;
      }
      return typeof result === 'function' ? result() : result;
    },
  };
}

describe('FreeGamesService.refresh', () => {
  test('agrega los juegos de todos los providers, deduplica y persiste', async () => {
    const clockValues = [new Date('2026-12-13T17:00:00.000Z'), new Date('2026-12-13T17:00:02.000Z')];
    const upserted = [];
    const logger = createLoggerSpy();
    const service = new FreeGamesService({
      providers: [
        createProvider('epic', [epicGame(), epicGame()]),
        createProvider('steam', [steamGame()]),
      ],
      repository: {
        upsertMany: async (games) => {
          upserted.push(...games);
          return games.length;
        },
      },
      logger,
      clock: () => clockValues.shift(),
    });

    const summary = await service.refresh();

    assert.equal(summary.found, 3);
    assert.equal(summary.unique, 2);
    assert.equal(summary.saved, 2);
    assert.equal(summary.affectedRows, 2);
    assert.equal(summary.durationMs, 2000);
    assert.equal(summary.startedAt, '2026-12-13T17:00:00.000Z');
    assert.equal(summary.finishedAt, '2026-12-13T17:00:02.000Z');
    assert.deepEqual(summary.providers, [
      { provider: 'epic', ok: true, found: 2 },
      { provider: 'steam', ok: true, found: 1 },
    ]);
    assert.equal(upserted.length, 2);
    assert.equal(upserted[0].fetchedAt.toISOString(), '2026-12-13T17:00:00.000Z');
    assert.equal(logger.infos.length, 2);
    assert.match(logger.infos[0].message, /Iniciando/);
    assert.match(logger.infos[1].message, /completado/i);
  });

  test('aísla el fallo de un provider y continúa con los demás', async () => {
    const logger = createLoggerSpy();
    const service = new FreeGamesService({
      providers: [
        createProvider('epic', new Error('HTTP 500')),
        createProvider('steam', [steamGame()]),
      ],
      repository: { upsertMany: async (games) => games.length },
      logger,
      clock: () => NOW,
    });

    const summary = await service.refresh();

    assert.equal(summary.providers[0].ok, false);
    assert.equal(summary.providers[0].error, 'HTTP 500');
    assert.equal(summary.providers[0].found, 0);
    assert.equal(summary.providers[1].ok, true);
    assert.equal(summary.saved, 1);
    assert.equal(logger.warns.length, 1);
  });

  test('descarta juegos inválidos devueltos por un provider', async () => {
    const logger = createLoggerSpy();
    const service = new FreeGamesService({
      providers: [createProvider('epic', [epicGame(), { title: 'sin tienda' }])],
      repository: { upsertMany: async (games) => games.length },
      logger,
      clock: () => NOW,
    });

    const summary = await service.refresh();

    assert.equal(summary.found, 2);
    assert.equal(summary.unique, 1);
    assert.equal(summary.invalid, 1);
    assert.equal(logger.warns.length, 1);
  });

  test('no consulta la base de datos si no hay juegos', async () => {
    let called = false;
    const service = new FreeGamesService({
      providers: [createProvider('epic', [])],
      repository: {
        upsertMany: async () => {
          called = true;
          return 0;
        },
      },
      clock: () => NOW,
    });

    const summary = await service.refresh();

    assert.equal(called, false);
    assert.equal(summary.saved, 0);
  });

  test('comparte la promesa de un refresco en curso', async () => {
    let resolveProvider;
    const provider = createProvider(
      'epic',
      () => new Promise((resolve) => { resolveProvider = resolve; }),
    );
    let upserts = 0;
    const service = new FreeGamesService({
      providers: [provider],
      repository: {
        upsertMany: async (games) => {
          upserts += 1;
          return games.length;
        },
      },
      clock: () => NOW,
    });

    const first = service.refresh();
    const second = service.refresh();
    assert.equal(first, second);

    resolveProvider([epicGame()]);
    const [summary] = await Promise.all([first, second]);

    assert.equal(summary.saved, 1);
    assert.equal(upserts, 1);
  });

  test('permite un nuevo refresco después de que termina el anterior', async () => {
    let calls = 0;
    const service = new FreeGamesService({
      providers: [createProvider('epic', () => {
        calls += 1;
        return [epicGame()];
      })],
      repository: { upsertMany: async (games) => games.length },
      clock: () => NOW,
    });

    await service.refresh();
    await service.refresh();

    assert.equal(calls, 2);
  });

  test('propaga y registra los errores de la base de datos', async () => {
    const logger = createLoggerSpy();
    const service = new FreeGamesService({
      providers: [createProvider('epic', [epicGame()])],
      repository: {
        upsertMany: async () => {
          throw new Error('conexión perdida');
        },
      },
      logger,
      clock: () => NOW,
    });

    await assert.rejects(service.refresh(), /conexión perdida/);
    assert.equal(logger.errors.length, 1);
  });

  test('valida sus dependencias', () => {
    assert.throws(() => new FreeGamesService({}), /providers/i);
    assert.throws(
      () => new FreeGamesService({ providers: [], repository: {} }),
      /repository/i,
    );
  });
});
