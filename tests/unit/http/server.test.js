import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

import { createHttpServer, createRequestHandler } from '../../../src/http/server.js';
import { createAuthService } from '../../../src/auth/service.js';
import { ValidationError } from '../../../src/lib/errors.js';

const JWT_SECRET = 'secreto-de-test-con-mas-de-32-caracteres-1234';
const PASSWORD = 'test-password-123';
const PASSWORD_HASH = bcrypt.hashSync(PASSWORD, 4);

const AUTH_CONFIG = {
  jwtSecret: JWT_SECRET,
  jwtExpiresIn: '1h',
  jwtIssuer: 'rss-game-node',
  jwtAudience: 'rss-game-node-api',
  username: 'admin',
  role: 'admin',
  passwordHash: PASSWORD_HASH,
  configured: true,
};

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

function createAuthServiceForTests(config = AUTH_CONFIG) {
  return createAuthService({ auth: config });
}

async function startServer(overrides = {}) {
  const listCalls = [];
  const refreshCalls = [];
  const logger = overrides.logger ?? createLoggerSpy();
  const authService = overrides.authService ?? createAuthServiceForTests();
  const queryService = overrides.queryService ?? {
    list: async (query) => {
      listCalls.push(query);
      return {
        data: [sampleGame],
        pagination: { currentPage: 1, perPage: 10, totalRecords: 1, totalPages: 1 },
      };
    },
  };
  const freeGamesService = overrides.freeGamesService ?? {
    refresh: async () => {
      refreshCalls.push(true);
      return { ok: true, saved: 1 };
    },
  };
  const security = {
    corsOrigins: ['http://app.test'],
    trustProxy: false,
    jsonBodyLimitBytes: 10 * 1024,
    rateLimit: {
      apiWindowMs: 60000,
      apiMax: 1000,
      authWindowMs: 60000,
      authMax: 5,
    },
    ...overrides.security,
  };
  const errorTracker = overrides.errorTracker ?? {
    captured: [],
    captureException(error, context) {
      this.captured.push({ error, context });
      return true;
    },
  };

  const server = createHttpServer({
    gamesQueryService: queryService,
    freeGamesService,
    authService,
    security,
    errorTracker,
    nodeEnv: 'test',
    logger,
    version: '9.9.9',
    startedAt: overrides.startedAt,
    now: overrides.now,
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const adminToken = authService.issueToken({ username: 'admin', role: 'admin' }).token;
  const userToken = authService.issueToken({ username: 'normal', role: 'user' }).token;

  return {
    server,
    baseUrl,
    listCalls,
    refreshCalls,
    logger,
    errorTracker,
    adminToken,
    userToken,
    authService,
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

function authHeaders(token) {
  return { authorization: `Bearer ${token}` };
}

function fakeResponse() {
  return {
    statusCode: 200,
    headers: {},
    headersSent: false,
    body: null,
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    end(body) {
      this.body = body;
    },
  };
}

describe('GET /health', () => {
  test('es público y responde estado sin tocar la base de datos', async () => {
    await withServer({ startedAt: Date.now() - 61_000 }, async ({ baseUrl }) => {
      const response = await fetch(`${baseUrl}/health`);
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.status, 'ok');
      assert.equal(body.version, '9.9.9');
      assert.equal(body.auth, 'jwt');
      assert.ok(body.uptimeSeconds >= 60);
    });
  });

  test('responde 405 para métodos no permitidos', async () => {
    await withServer({}, async ({ baseUrl }) => {
      const response = await fetch(`${baseUrl}/health`, { method: 'POST' });
      const body = await response.json();

      assert.equal(response.status, 405);
      assert.equal(response.headers.get('allow'), 'GET, HEAD');
      assert.deepEqual(body, { error: 'Método no permitido' });
    });
  });
});

describe('autenticación JWT', () => {
  test('rechaza /api/games sin token con 401 y WWW-Authenticate', async () => {
    await withServer({}, async ({ baseUrl }) => {
      const response = await fetch(`${baseUrl}/api/games`);
      const body = await response.json();

      assert.equal(response.status, 401);
      assert.equal(response.headers.get('www-authenticate'), 'Bearer');
      assert.deepEqual(body, { error: 'No autorizado' });
    });
  });

  test('rechaza un token inválido o expirado', async () => {
    await withServer({}, async ({ baseUrl }) => {
      const invalid = await fetch(`${baseUrl}/api/games`, {
        headers: { authorization: 'Bearer token-invalido' },
      });
      assert.equal(invalid.status, 401);

      const expired = jwt.sign({ role: 'admin' }, JWT_SECRET, {
        subject: 'admin',
        issuer: 'rss-game-node',
        audience: 'rss-game-node-api',
        expiresIn: -60,
      });
      const expiredResponse = await fetch(`${baseUrl}/api/games`, {
        headers: { authorization: `Bearer ${expired}` },
      });
      assert.equal(expiredResponse.status, 401);
    });
  });

  test('POST /api/auth/login emite un JWT válido para /api/auth/me', async () => {
    await withServer({}, async ({ baseUrl }) => {
      const login = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: PASSWORD }),
      });
      const session = await login.json();

      assert.equal(login.status, 200);
      assert.equal(login.headers.get('cache-control'), 'no-store');
      assert.equal(login.headers.get('pragma'), 'no-cache');
      assert.equal(session.tokenType, 'Bearer');
      assert.ok(session.expiresAt);
      assert.equal(typeof session.token, 'string');

      const me = await fetch(`${baseUrl}/api/auth/me`, {
        headers: authHeaders(session.token),
      });
      const auth = await me.json();

      assert.equal(me.status, 200);
      assert.deepEqual(auth, { username: 'admin', role: 'admin' });
      assert.equal(me.headers.get('cache-control'), 'no-store');
    });
  });

  test('devuelve 401 con credenciales incorrectas y 400 si faltan', async () => {
    await withServer({}, async ({ baseUrl }) => {
      const wrong = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'mal' }),
      });
      assert.equal(wrong.status, 401);
      assert.deepEqual(await wrong.json(), { error: 'Credenciales inválidas' });

      const missing = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'admin' }),
      });
      assert.equal(missing.status, 400);
      assert.deepEqual(await missing.json(), {
        error: 'Usuario y contraseña son obligatorios',
      });
    });
  });

  test('rechaza credenciales demasiado largas y JSON inválido o enorme', async () => {
    await withServer({}, async ({ baseUrl }) => {
      const tooLong = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'a'.repeat(101), password: 'x' }),
      });
      assert.equal(tooLong.status, 400);

      const invalidJson = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"username": ',
      });
      assert.equal(invalidJson.status, 400);
      assert.deepEqual(await invalidJson.json(), { error: 'Petición inválida' });

      const tooLarge = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'a'.repeat(20000), password: 'x' }),
      });
      assert.equal(tooLarge.status, 413);
      assert.deepEqual(await tooLarge.json(), {
        error: 'El cuerpo de la petición es demasiado grande',
      });
    });
  });

  test('aplica rate limiting específico al login', async () => {
    await withServer(
      {
        security: {
          rateLimit: { apiWindowMs: 60000, apiMax: 1000, authWindowMs: 60000, authMax: 2 },
        },
      },
      async ({ baseUrl }) => {
        const attempt = () =>
          fetch(`${baseUrl}/api/auth/login`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ username: 'admin', password: 'mal' }),
          });

        assert.equal((await attempt()).status, 401);
        assert.equal((await attempt()).status, 401);
        const blocked = await attempt();

        assert.equal(blocked.status, 429);
        assert.equal(blocked.headers.get('ratelimit-limit'), '2');
        assert.ok(blocked.headers.get('ratelimit-remaining'));
        assert.ok(blocked.headers.get('retry-after'));
        assert.deepEqual(await blocked.json(), {
          error: 'Demasiados intentos de inicio de sesión. Inténtalo más tarde.',
        });
      },
    );
  });

  test('aplica rate limiting global a /api', async () => {
    await withServer(
      {
        security: {
          rateLimit: { apiWindowMs: 60000, apiMax: 2, authWindowMs: 60000, authMax: 1000 },
        },
      },
      async ({ baseUrl, adminToken }) => {
        const get = () => fetch(`${baseUrl}/api/games`, { headers: authHeaders(adminToken) });

        assert.equal((await get()).status, 200);
        assert.equal((await get()).status, 200);
        const blocked = await get();

        assert.equal(blocked.status, 429);
        assert.deepEqual(await blocked.json(), {
          error: 'Demasiadas solicitudes. Inténtalo más tarde.',
        });
      },
    );
  });
});

describe('GET /api/games', () => {
  test('devuelve los juegos serializados y la paginación', async () => {
    await withServer({}, async ({ baseUrl, adminToken, listCalls }) => {
      const response = await fetch(`${baseUrl}/api/games`, {
        headers: authHeaders(adminToken),
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.deepEqual(listCalls, [{ page: null, limit: null, store: null }]);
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
      assert.deepEqual(body.pagination, {
        currentPage: 1,
        perPage: 10,
        totalRecords: 1,
        totalPages: 1,
      });
    });
  });

  test('reenvía los filtros de la query string', async () => {
    await withServer({}, async ({ baseUrl, adminToken, listCalls }) => {
      const response = await fetch(`${baseUrl}/api/games?page=2&limit=5&store=epic`, {
        headers: authHeaders(adminToken),
      });

      assert.equal(response.status, 200);
      assert.deepEqual(listCalls, [{ page: '2', limit: '5', store: 'epic' }]);
    });
  });

  test('normaliza la barra final de la ruta', async () => {
    await withServer({}, async ({ baseUrl, adminToken }) => {
      const response = await fetch(`${baseUrl}/api/games/`, {
        headers: authHeaders(adminToken),
      });
      assert.equal(response.status, 200);
    });
  });

  test('responde 400 ante parámetros inválidos', async () => {
    const queryService = {
      list: async () => {
        throw new ValidationError('limit', 'limit debe ser un entero mayor o igual a 1');
      },
    };

    await withServer({ queryService }, async ({ baseUrl, adminToken, errorTracker }) => {
      const response = await fetch(`${baseUrl}/api/games?limit=abc`, {
        headers: authHeaders(adminToken),
      });
      const body = await response.json();

      assert.equal(response.status, 400);
      assert.deepEqual(body, { error: 'limit debe ser un entero mayor o igual a 1' });
      assert.equal(errorTracker.captured.length, 0, 'los 4xx no se reportan a Sentry');
    });
  });

  test('responde 500 sin filtrar detalles internos', async () => {
    const logger = createLoggerSpy();
    const queryService = {
      list: async () => {
        throw new Error('conexión a MariaDB perdida');
      },
    };

    await withServer({ queryService, logger }, async ({ baseUrl, adminToken, errorTracker }) => {
      const response = await fetch(`${baseUrl}/api/games`, {
        headers: authHeaders(adminToken),
      });
      const body = await response.json();

      assert.equal(response.status, 500);
      assert.deepEqual(body, { error: 'Error interno del servidor' });
      assert.doesNotMatch(JSON.stringify(body), /MariaDB/);
      assert.equal(logger.errors.length, 1);
      assert.ok(logger.errors[0].fields.requestId);
      assert.equal(errorTracker.captured.length, 1);
      assert.equal(errorTracker.captured[0].context.status, 500);
      assert.equal(errorTracker.captured[0].context.source, 'http');
      assert.ok(errorTracker.captured[0].context.requestId);
    });
  });

  test('responde 503 si MariaDB no está disponible y 504 si la query expira', async () => {
    const unavailable = {
      list: async () => {
        throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
      },
    };

    await withServer({ queryService: unavailable }, async ({ baseUrl, adminToken, errorTracker }) => {
      const response = await fetch(`${baseUrl}/api/games`, {
        headers: authHeaders(adminToken),
      });

      assert.equal(response.status, 503);
      assert.equal(response.headers.get('retry-after'), '5');
      assert.deepEqual(await response.json(), { error: 'Servicio temporalmente no disponible' });
      assert.equal(errorTracker.captured.length, 1);
      assert.equal(errorTracker.captured[0].context.status, 503);
    });

    const timeout = {
      list: async () => {
        throw Object.assign(new Error('inactivity timeout'), {
          code: 'PROTOCOL_SEQUENCE_TIMEOUT',
        });
      },
    };

    await withServer({ queryService: timeout }, async ({ baseUrl, adminToken, errorTracker }) => {
      const response = await fetch(`${baseUrl}/api/games`, {
        headers: authHeaders(adminToken),
      });

      assert.equal(response.status, 504);
      assert.match((await response.json()).error, /consulta/i);
      assert.equal(errorTracker.captured.length, 1);
      assert.equal(errorTracker.captured[0].context.status, 504);
    });
  });
});

describe('POST /api/games/refresh', () => {
  test('exige JWT y rol admin', async () => {
    await withServer({}, async ({ baseUrl, adminToken, userToken, refreshCalls }) => {
      const noToken = await fetch(`${baseUrl}/api/games/refresh`, { method: 'POST' });
      assert.equal(noToken.status, 401);

      const userRole = await fetch(`${baseUrl}/api/games/refresh`, {
        method: 'POST',
        headers: authHeaders(userToken),
      });
      assert.equal(userRole.status, 403);
      assert.deepEqual(await userRole.json(), { error: 'Acceso denegado' });

      const admin = await fetch(`${baseUrl}/api/games/refresh`, {
        method: 'POST',
        headers: authHeaders(adminToken),
      });
      assert.equal(admin.status, 200);
      assert.deepEqual(await admin.json(), { ok: true, saved: 1 });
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

    await withServer({ freeGamesService, logger }, async ({ baseUrl, adminToken, errorTracker }) => {
      const response = await fetch(`${baseUrl}/api/games/refresh`, {
        method: 'POST',
        headers: authHeaders(adminToken),
      });

      assert.equal(response.status, 500);
      assert.equal(logger.errors.length, 1);
      assert.equal(errorTracker.captured.length, 1);
      assert.equal(errorTracker.captured[0].context.status, 500);
    });
  });

  test('responde 405 para GET', async () => {
    await withServer({}, async ({ baseUrl }) => {
      const response = await fetch(`${baseUrl}/api/games/refresh`);
      assert.equal(response.status, 405);
      assert.equal(response.headers.get('allow'), 'POST');
    });
  });
});

describe('endurecimiento de la capa HTTP', () => {
  test('añade cabeceras de seguridad, request-id y timing', async () => {
    await withServer({}, async ({ baseUrl, adminToken }) => {
      const response = await fetch(`${baseUrl}/api/games`, {
        headers: { ...authHeaders(adminToken), 'x-request-id': 'req-1234-abcd' },
      });

      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(response.headers.get('x-frame-options'), 'SAMEORIGIN');
      assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
      assert.ok(response.headers.get('strict-transport-security'));
      assert.ok(response.headers.get('content-security-policy'));
      assert.equal(response.headers.get('x-powered-by'), null);
      assert.equal(response.headers.get('x-request-id'), 'req-1234-abcd');
      assert.match(response.headers.get('server-timing'), /total;dur=/);
      assert.match(response.headers.get('x-response-time'), /ms$/);
      assert.ok(response.headers.get('ratelimit-limit'));
    });
  });

  test('genera un request-id si el entrante no es válido', async () => {
    await withServer({}, async ({ baseUrl }) => {
      const response = await fetch(`${baseUrl}/health`, {
        headers: { 'x-request-id': 'con espacios' },
      });

      assert.match(response.headers.get('x-request-id'), /^[0-9a-f-]{36}$/);
    });
  });

  test('CORS permite la allowlist y responde preflight', async () => {
    await withServer({}, async ({ baseUrl, adminToken }) => {
      const allowed = await fetch(`${baseUrl}/api/games`, {
        headers: { ...authHeaders(adminToken), origin: 'http://app.test' },
      });
      assert.equal(allowed.headers.get('access-control-allow-origin'), 'http://app.test');

      const rejected = await fetch(`${baseUrl}/api/games`, {
        headers: { ...authHeaders(adminToken), origin: 'http://malo.test' },
      });
      assert.equal(rejected.headers.get('access-control-allow-origin'), null);

      const preflight = await fetch(`${baseUrl}/api/games`, {
        method: 'OPTIONS',
        headers: {
          origin: 'http://app.test',
          'access-control-request-method': 'GET',
        },
      });
      assert.equal(preflight.status, 204);
      assert.match(preflight.headers.get('access-control-allow-methods'), /GET/);
      assert.match(preflight.headers.get('access-control-allow-headers'), /Authorization/);
      assert.match(preflight.headers.get('access-control-allow-headers'), /apikey/);
    });
  });

  test('responde 404 JSON para rutas desconocidas', async () => {
    await withServer({}, async ({ baseUrl }) => {
      const response = await fetch(`${baseUrl}/no-existe`);
      const body = await response.json();

      assert.equal(response.status, 404);
      assert.deepEqual(body, { error: 'Ruta no encontrada' });
    });
  });

  test('responde 405 con cabecera Allow para métodos no permitidos', async () => {
    await withServer({}, async ({ baseUrl, adminToken }) => {
      const response = await fetch(`${baseUrl}/api/games`, {
        method: 'POST',
        headers: authHeaders(adminToken),
      });

      assert.equal(response.status, 405);
      assert.equal(response.headers.get('allow'), 'GET, HEAD');
      assert.deepEqual(await response.json(), { error: 'Método no permitido' });
    });
  });

  test('devuelve 400 si la URL de la petición es inválida', async () => {
    const handler = createRequestHandler({
      gamesQueryService: { list: async () => ({}) },
      freeGamesService: { refresh: async () => ({}) },
      authService: createAuthServiceForTests(),
    });
    const res = fakeResponse();

    await handler({ method: 'GET', url: 'http://[invalid', headers: {}, socket: {} }, res);

    assert.equal(res.statusCode, 400);
    assert.deepEqual(JSON.parse(res.body), { error: 'Petición inválida' });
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
    assert.throws(
      () =>
        createHttpServer({
          gamesQueryService: { list: async () => ({}) },
          freeGamesService: { refresh: async () => ({}) },
        }),
      /authService/i,
    );
  });
});


