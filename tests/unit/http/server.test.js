import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';

import { createHttpServer, createRequestHandler } from '../../../src/http/server.js';
import { ValidationError } from '../../../src/lib/errors.js';

const NOW = new Date('2026-12-13T17:00:00.000Z');

const sampleGame = {
  store: 'epic',
  externalId: 'epic-1',
  title: 'Juego gratis',
  description: 'Descripción',
  storeUrl: 'https://store.test/juego',
  imageUrl: 'https://img.test/juego.jpg',
  originalPrice: 39.99,
  salePrice: 0,
  currency: 'USD',
  startsAt: new Date('2026-12-10T16:00:00.000Z'),
  endsAt: null,
  fetchedAt: NOW,
};

function createLoggerSpy() {
  return {
    infos: [],
    errors: [],
    info(message, fields) {
      this.infos.push({ message, fields });
    },
    error(message, fields) {
      this.errors.push({ message, fields });
    },
  };
}

async function startServer(overrides = {}) {
  const listCalls = [];
  const refreshCalls = [];
  const logger = overrides.logger ?? createLoggerSpy();
  const queryService = overrides.queryService ?? {
    list: async (query) => {
      listCalls.push(query);
      return { items: [sampleGame], total: 1, limit: 50, offset: 0, hasMore: false };
    },
  };
  const freeGamesService = overrides.freeGamesService ?? {
    refresh: async () => {
      refreshCalls.push(true);
      return { ok: true, saved: 1 };
    },
  };

  const server = createHttpServer({
    gamesQueryService: queryService,
    freeGamesService,
    logger,
    refreshToken: overrides.refreshToken ?? null,
    version: '9.9.9',
    startedAt: overrides.startedAt,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    server,
    baseUrl,
    listCalls,
    refreshCalls,
    logger,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

const servers = [];

after(async () => {
  await Promise.all(servers.map((server) => server.close()));
});

async function withServer(overrides, run) {
  const context = await startServer(overrides);
  servers.push(context);
  try {
    await run(context);
  } finally {
    await context.close();
  }
}

describe('GET /health', () => {
  test('responde el estado del servicio', async () => {
    await withServer({ startedAt: Date.now() - 61_000 }, async ({ baseUrl }) => {
      const response = await fetch(`${baseUrl}/health`);
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type'), /application\/json/);
      assert.equal(body.status, 'ok');
      assert.equal(body.version, '9.9.9');
      assert.ok(body.uptimeSeconds >= 60);
      assert.match(body.timestamp, /^\d{4}-\d{2}-\d{2}T/);
    });
  });
});

describe('GET /api/games', () => {
  test('devuelve los juegos serializados y la paginación', async () => {
    await withServer({}, async ({ baseUrl, listCalls }) => {
      const response = await fetch(`${baseUrl}/api/games`);
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.deepEqual(listCalls, [{ limit: null, offset: null, store: null }]);
      assert.equal(body.data.length, 1);
      assert.deepEqual(body.data[0], {
        store: 'epic',
        storeName: 'Epic Games Store',
        externalId: 'epic-1',
        title: 'Juego gratis',
        description: 'Descripción',
        storeUrl: 'https://store.test/juego',
        imageUrl: 'https://img.test/juego.jpg',
        originalPrice: 39.99,
        salePrice: 0,
        currency: 'USD',
        startsAt: '2026-12-10T16:00:00.000Z',
        endsAt: null,
        fetchedAt: '2026-12-13T17:00:00.000Z',
      });
      assert.deepEqual(body.pagination, { total: 1, limit: 50, offset: 0, hasMore: false });
    });
  });

  test('reenvía los filtros de la query string', async () => {
    await withServer({}, async ({ baseUrl, listCalls }) => {
      const response = await fetch(`${baseUrl}/api/games?limit=5&offset=10&store=epic`);

      assert.equal(response.status, 200);
      assert.deepEqual(listCalls, [{ limit: '5', offset: '10', store: 'epic' }]);
    });
  });

  test('normaliza la barra final de la ruta', async () => {
    await withServer({}, async ({ baseUrl }) => {
      const response = await fetch(`${baseUrl}/api/games/`);
      assert.equal(response.status, 200);
    });
  });

  test('responde 400 ante parámetros inválidos', async () => {
    const queryService = {
      list: async () => {
        throw new ValidationError('limit', 'limit debe ser un entero mayor o igual a 1');
      },
    };

    await withServer({ queryService }, async ({ baseUrl }) => {
      const response = await fetch(`${baseUrl}/api/games?limit=abc`);
      const body = await response.json();

      assert.equal(response.status, 400);
      assert.deepEqual(body.error, {
        code: 'VALIDATION_ERROR',
        message: 'limit debe ser un entero mayor o igual a 1',
        field: 'limit',
      });
    });
  });

  test('responde 500 sin filtrar detalles internos', async () => {
    const logger = createLoggerSpy();
    const queryService = {
      list: async () => {
        throw new Error('conexión a MariaDB perdida');
      },
    };

    await withServer({ queryService, logger }, async ({ baseUrl }) => {
      const response = await fetch(`${baseUrl}/api/games`);
      const body = await response.json();

      assert.equal(response.status, 500);
      assert.equal(body.error.code, 'INTERNAL_ERROR');
      assert.doesNotMatch(JSON.stringify(body), /MariaDB/);
      assert.equal(logger.errors.length, 1);
    });
  });
});

describe('POST /api/games/refresh', () => {
  test('ejecuta el refresco cuando no hay token configurado', async () => {
    await withServer({}, async ({ baseUrl, refreshCalls }) => {
      const response = await fetch(`${baseUrl}/api/games/refresh`, { method: 'POST' });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.deepEqual(body, { ok: true, saved: 1 });
      assert.equal(refreshCalls.length, 1);
    });
  });

  test('exige el token configurado', async () => {
    await withServer({ refreshToken: 'secreto' }, async ({ baseUrl, refreshCalls }) => {
      const unauthorized = await fetch(`${baseUrl}/api/games/refresh`, { method: 'POST' });
      const wrong = await fetch(`${baseUrl}/api/games/refresh`, {
        method: 'POST',
        headers: { authorization: 'Bearer incorrecto' },
      });

      assert.equal(unauthorized.status, 401);
      assert.equal(wrong.status, 401);
      assert.equal(refreshCalls.length, 0);

      const authorized = await fetch(`${baseUrl}/api/games/refresh`, {
        method: 'POST',
        headers: { authorization: 'Bearer secreto' },
      });
      assert.equal(authorized.status, 200);
      assert.equal(refreshCalls.length, 1);
    });
  });

  test('responde 500 si el refresco falla', async () => {
    const logger = createLoggerSpy();
    const freeGamesService = {
      refresh: async () => {
        throw new Error('base de datos caída');
      },
    };

    await withServer({ freeGamesService, logger }, async ({ baseUrl }) => {
      const response = await fetch(`${baseUrl}/api/games/refresh`, { method: 'POST' });
      const body = await response.json();

      assert.equal(response.status, 500);
      assert.equal(body.error.code, 'INTERNAL_ERROR');
      assert.equal(logger.errors.length, 1);
    });
  });
});

describe('routing y errores', () => {
  test('devuelve 404 JSON para rutas desconocidas', async () => {
    await withServer({}, async ({ baseUrl }) => {
      const response = await fetch(`${baseUrl}/no-existe`);
      const body = await response.json();

      assert.equal(response.status, 404);
      assert.equal(body.error.code, 'NOT_FOUND');
    });
  });

  test('devuelve 405 con cabecera Allow para métodos no permitidos', async () => {
    await withServer({}, async ({ baseUrl }) => {
      const response = await fetch(`${baseUrl}/api/games`, { method: 'POST' });
      const body = await response.json();

      assert.equal(response.status, 405);
      assert.equal(response.headers.get('allow'), 'GET');
      assert.equal(body.error.code, 'METHOD_NOT_ALLOWED');
    });
  });

  test('valida las dependencias del servidor', () => {
    assert.throws(() => createHttpServer({}), /gamesQueryService/i);
    assert.throws(
      () =>
        createHttpServer({
          gamesQueryService: { list: async () => ({}) },
          freeGamesService: {},
        }),
      /freeGamesService/i,
    );
  });

  test('devuelve 400 si la URL de la petición es inválida', async () => {
    const handler = createRequestHandler({
      gamesQueryService: {
        list: async () => ({ items: [], total: 0, limit: 50, offset: 0, hasMore: false }),
      },
      freeGamesService: { refresh: async () => ({ ok: true }) },
    });
    const response = {
      statusCode: null,
      headers: {},
      body: null,
      setHeader(name, value) {
        this.headers[name] = value;
      },
      end(body) {
        this.body = body;
      },
    };

    await handler({ method: 'GET', url: 'http://[invalid', headers: {} }, response);

    assert.equal(response.statusCode, 400);
    assert.equal(JSON.parse(response.body).error.code, 'BAD_REQUEST');
  });
});

