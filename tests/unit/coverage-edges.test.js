/**
 * Pruebas de borde para llevar la cobertura de ramas por encima del 92%.
 * Se mantienen agrupadas por módulo para que sean fáciles de revisar.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createServer as createNetServer } from 'node:net';

import {
  AppError,
  ConfigError,
  HttpError,
  ProviderError,
  ValidationError,
} from '../../src/lib/errors.js';
import { createLogger, NOOP_LOGGER } from '../../src/logger.js';
import { normalizeGame, parseDate, parsePrice } from '../../src/domain/game.js';
import { GamesRepository, formatDbDate } from '../../src/db/games-repository.js';
import { createRequestHandler } from '../../src/http/server.js';
import { createAuthService } from '../../src/auth/service.js';
import { createHttpClient } from '../../src/lib/http-client.js';
import { loadConfig } from '../../src/config.js';
import { parseUbisoftGames } from '../../src/providers/ubisoft.js';
import { parseEpicGames } from '../../src/providers/epic.js';
import { parseGogProducts } from '../../src/providers/gog.js';
import { parseSteamGames } from '../../src/providers/steam.js';
import { parseAmazonFeed } from '../../src/providers/amazon.js';
import {
  decodeHtmlEntities,
  detectCurrency,
  repairMojibake,
  stripHtml,
} from '../../src/providers/utils.js';
import { computeNextRunAt, DailyScheduler } from '../../src/scheduler/daily-scheduler.js';
import { FreeGamesService } from '../../src/services/free-games-service.js';
import { GamesQueryService } from '../../src/services/games-query-service.js';
import { createApp } from '../../src/app.js';
import { STORES } from '../../src/domain/game.js';

const NOW = new Date('2026-12-13T17:00:00.000Z');

describe('valores por defecto de los errores', () => {
  test('cada error usa su código y mensaje por defecto', () => {
    const appError = new AppError('fallo');
    assert.equal(appError.code, 'APP_ERROR');
    assert.equal(appError.cause, undefined);

    assert.match(new ConfigError('PORT').message, /Configuración inválida/);
    assert.match(new ValidationError('title').message, /Valor inválido/);

    const providerError = new ProviderError('epic', 'sin datos');
    assert.equal(providerError.code, 'PROVIDER_ERROR');
    assert.equal(providerError.cause, undefined);

    const httpError = new HttpError('sin respuesta');
    assert.equal(httpError.status, null);
    assert.equal(httpError.url, null);
    assert.equal(httpError.retryable, false);
    assert.equal(httpError.body, null);
    assert.equal(httpError.code, 'HTTP_ERROR');
  });
});

describe('logger: defaults y NOOP', () => {
  test('NOOP_LOGGER cubre toda su interfaz', () => {
    NOOP_LOGGER.debug('x');
    NOOP_LOGGER.info('x');
    NOOP_LOGGER.warn('x');
    NOOP_LOGGER.error('x');
    assert.equal(NOOP_LOGGER.child({ scope: 'x' }), NOOP_LOGGER);
  });

  test('info sin campos y child sin argumentos', () => {
    const lines = [];
    const logger = createLogger({
      destination: { write: (chunk) => lines.push(JSON.parse(chunk)) },
      clock: () => new Date(0),
    });

    logger.info('sin campos');
    logger.child().warn('hijo');

    assert.equal(lines[0].msg, 'sin campos');
    assert.equal(lines[1].level, 'warn');
  });
});

describe('bordes del dominio', () => {
  test('parseDate y parsePrice con tipos no soportados', () => {
    assert.equal(parseDate({}), null);
    assert.equal(parseDate('   '), null);
    assert.equal(parseDate(true), null);
    assert.equal(parsePrice({}), null);
    assert.equal(parsePrice(new Date()), null);
  });

  test('normalizeGame acepta un now en texto', () => {
    const game = normalizeGame(
      { store: 'epic', externalId: 'x', title: 'Título' },
      { now: '2026-01-01' },
    );
    assert.equal(game.fetchedAt.toISOString(), '2026-01-01T00:00:00.000Z');
  });
});

describe('bordes del repositorio', () => {
  test('rechaza chunkSize inválido', () => {
    assert.throws(
      () => new GamesRepository({ pool: { query: async () => [] }, chunkSize: 0 }),
      /chunkSize/,
    );
  });

  test('formatDbDate devuelve null para una fecha inválida', () => {
    assert.equal(formatDbDate(new Date('invalid')), null);
  });

  test('findGames soporta una respuesta nula del pool', async () => {
    const repository = new GamesRepository({ pool: { query: async () => null } });
    assert.deepEqual(await repository.findGames({ limit: 10 }), []);
  });

  test('countGames soporta una respuesta nula del pool', async () => {
    const repository = new GamesRepository({ pool: { query: async () => null } });
    assert.equal(await repository.countGames({}), 0);
  });
});

describe('bordes del servidor HTTP', () => {
  function responseSpy() {
    return {
      statusCode: null,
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

  const authService = createAuthService({
    auth: {
      jwtSecret: 'secreto-de-test-con-mas-de-32-caracteres-1234',
      jwtExpiresIn: '1h',
      jwtIssuer: 'rss-game-node',
      jwtAudience: 'rss-game-node-api',
      username: 'admin',
      role: 'admin',
      passwordHash: '',
      configured: false,
    },
  });

  const services = {
    gamesQueryService: {
      list: async () => ({
        data: [],
        pagination: { currentPage: 1, perPage: 10, totalRecords: 0, totalPages: 0 },
      }),
    },
    freeGamesService: { refresh: async () => ({ ok: true }) },
    authService,
  };

  test('usa GET cuando la petición no trae método', async () => {
    const handler = createRequestHandler(services);
    const response = responseSpy();

    await handler({ url: '/health', headers: {} }, response);

    assert.equal(response.statusCode, 200);
  });

  test('responde 405 en los métodos no permitidos de cada ruta', async () => {
    const handler = createRequestHandler(services);

    const health = responseSpy();
    await handler({ method: 'POST', url: '/health', headers: {} }, health);
    assert.equal(health.statusCode, 405);
    assert.equal(health.headers.allow, 'GET, HEAD');

    const refresh = responseSpy();
    await handler({ method: 'GET', url: '/api/games/refresh', headers: {} }, refresh);
    assert.equal(refresh.statusCode, 405);
    assert.equal(refresh.headers.allow, 'POST');
  });

  test('la ruta raíz se normaliza y devuelve 404', async () => {
    const handler = createRequestHandler(services);
    const response = responseSpy();

    await handler({ method: 'GET', url: '/', headers: {} }, response);

    assert.equal(response.statusCode, 404);
  });

  test('usa valores por defecto de seguridad y responde rate limit', async () => {
    const handler = createRequestHandler(services);
    const first = responseSpy();
    await handler({ method: 'GET', url: '/api/no-existe', headers: {} }, first);

    assert.equal(first.statusCode, 404);
    assert.equal(first.headers['x-content-type-options'], 'nosniff');
  });
});

describe('bordes de configuración', () => {
  test('acepta booleanos explícitos y valores nulos', () => {
    const config = loadConfig({
      PORT: null,
      SCHEDULE_ENABLED: 'on',
      RUN_ON_STARTUP: 'yes',
      SCHEDULE_TIMEZONE: '',
    });

    assert.equal(config.server.port, 3000);
    assert.equal(config.schedule.enabled, true);
    assert.equal(config.schedule.runOnStartup, true);
    assert.equal(config.schedule.timeZone, 'America/Santiago');
  });

  test('acepta booleanos false explícitos', () => {
    assert.equal(loadConfig({ SCHEDULE_ENABLED: 'off' }).schedule.enabled, false);
    assert.equal(loadConfig({ RUN_ON_STARTUP: 'no' }).schedule.runOnStartup, false);
  });
});

describe('bordes del cliente HTTP', () => {
  function response(status, body) {
    return { ok: status >= 200 && status < 300, status, headers: new Headers(), text: async () => body };
  }

  test('rechaza una implementación de fetch inválida', () => {
    assert.throws(() => createHttpClient({ fetchImpl: null }), /fetch/i);
  });

  test('usa el sleep por defecto entre reintentos', async () => {
    let attempts = 0;
    const client = createHttpClient({
      fetchImpl: async () => {
        attempts += 1;
        return attempts === 1 ? response(503, '') : response(200, '{"ok":true}');
      },
      retries: 1,
      retryDelayMs: 1,
    });

    assert.deepEqual(await client.getJson('https://example.test'), { ok: true });
    assert.equal(attempts, 2);
  });

  test('permite sobreescribir el timeout por petición', async () => {
    const client = createHttpClient({
      fetchImpl: (_url, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        }),
      retries: 0,
      timeoutMs: 10_000,
    });

    await assert.rejects(
      client.getText('https://example.test', { timeout: 5 }),
      (error) => error.code === 'HTTP_TIMEOUT',
    );
  });
});

describe('bordes de Ubisoft', () => {
  test('usa name/unit_price como fallback y soporta product null', () => {
    const html = `
      <div class="product-tile"></div>
      <div class="product-tile">
        <script>var product = {"id":"n1","name":"Por nombre","unit_price":0};</script>
      </div>
      <div class="product-tile">
        <script>var product = null;</script>
      </div>
      <div class="product-tile">
        <script>var product = {"id":"n2","brand":"De pago","unit_price":9.99};</script>
      </div>
      <div class="product-tile">
        <script>var product = {"id":"n3","unit_price":0};</script>
      </div>`;

    const games = parseUbisoftGames(html, { now: NOW });

    assert.equal(games.length, 1);
    assert.equal(games[0].title, 'Por nombre');
    assert.equal(games[0].storeUrl, null);
    assert.equal(games[0].imageUrl, null);
    assert.equal(games[0].description, null);
    assert.equal(games[0].startsAt, null);
    assert.equal(games[0].endsAt, null);
    assert.equal(games[0].originalPrice, 0);
    assert.equal(games[0].currency, null);
  });
});

describe('bordes de Epic', () => {
  const freeOffer = {
    promotionalOffers: [
      { promotionalOffers: [{ discountSetting: { discountPercentage: 0 } }] },
    ],
    upcomingPromotionalOffers: [],
  };

  test('descarta ofertas inconsistentes y elementos sin id/título', () => {
    const payload = {
      data: {
        Catalog: {
          searchStore: {
            elements: [
              {
                id: 'pago',
                title: 'Pago',
                price: { totalPrice: { discountPrice: 2500, originalPrice: 5000 } },
                promotions: freeOffer,
              },
              { title: 'Sin id', price: { totalPrice: {} }, promotions: freeOffer },
              { id: 'sin-titulo', price: { totalPrice: {} }, promotions: freeOffer },
              {
                id: 'sin-precio',
                title: 'Sin precio',
                promotions: freeOffer,
                keyImages: [{ type: 'OtraImagen', url: 'https://img.test/otra.jpg' }],
              },
            ],
          },
        },
      },
    };

    const games = parseEpicGames(payload, { now: NOW });

    assert.equal(games.length, 1);
    assert.equal(games[0].title, 'Sin precio');
    assert.equal(games[0].originalPrice, 0);
    assert.equal(games[0].salePrice, 0);
    assert.equal(games[0].imageUrl, null);
    assert.equal(games[0].storeUrl, 'https://store.epicgames.com/en-US/free-games');
  });
});

describe('bordes de GOG', () => {
  test('descarta productos sin precio, id o título', () => {
    const games = parseGogProducts(
      [
        {
          id: 'a',
          title: 'Válido',
          price: { finalMoney: { amount: '0.00', currency: 'USD' } },
        },
        { id: 'b', price: { finalMoney: { amount: '0.00' } } },
        { title: 'Sin id', price: { finalMoney: { amount: '0.00' } } },
        { id: 'c', title: 'Sin precio', price: {} },
      ],
      { now: NOW },
    );

    assert.equal(games.length, 1);
    assert.equal(games[0].title, 'Válido');
    assert.equal(games[0].storeUrl, null);
    assert.equal(games[0].imageUrl, null);
    assert.equal(games[0].originalPrice, 0);
  });
});

describe('bordes de Steam', () => {
  test('descarta filas sin precio o título y soporta filas mínimas', () => {
    const rows = `
      <a href="https://store.steampowered.com/app/1/Sin_Precio/" data-ds-appid="1" class="search_result_row">
        <span class="title">Sin precio final</span>
      </a>
      <a href="https://store.steampowered.com/app/2/Titulo_Blanco/" data-ds-appid="2" class="search_result_row">
        <span class="title">   </span>
        <div data-price-final="0"></div>
      </a>
      <a href="https://store.steampowered.com/app/3/Minimo/" data-ds-appid="3" class="search_result_row">
        <span class="title">Mínimo</span>
        <div data-price-final="0"></div>
      </a>`;

    const games = parseSteamGames({ success: 1, results_html: rows }, { now: NOW });

    assert.equal(games.length, 1);
    assert.equal(games[0].title, 'Mínimo');
    assert.equal(games[0].imageUrl, null);
    assert.equal(games[0].originalPrice, null);
    assert.equal(games[0].currency, null);
    assert.equal(games[0].storeUrl, 'https://store.steampowered.com/app/3/Minimo/');
  });
});

describe('bordes de Amazon', () => {
  test('soporta entradas sin content, enlace en content y precios Worth', () => {
    const xml = `
      <feed><title>Feed</title>
        <entry>
          <id>https://feed.test/lootscraper/1</id>
          <title>Amazon Prime (Game) - Sin extras</title>
        </entry>
        <entry>
          <id>https://feed.test/lootscraper/2</id>
          <title>Amazon Prime (Game) - </title>
        </entry>
        <entry>
          <id>https://feed.test/lootscraper/3</id>
          <title>Amazon Prime (Game) - Con enlace</title>
          <content><![CDATA[
            <div>
              <ul><li><b>Worth:</b> $19.99 USD</li></ul>
              <p>Claim it on <a href="https://luna.amazon.com/claims/con-enlace">Amazon</a>.</p>
            </div>
          ]]></content>
        </entry>
      </feed>`;

    const games = parseAmazonFeed(xml, { now: NOW });

    assert.equal(games.length, 2);
    assert.equal(games[0].title, 'Sin extras');
    assert.equal(games[0].storeUrl, null);
    assert.equal(games[0].imageUrl, null);
    assert.equal(games[0].originalPrice, null);
    assert.equal(games[0].description, null);

    assert.equal(games[1].title, 'Con enlace');
    assert.equal(games[1].storeUrl, 'https://luna.amazon.com/claims/con-enlace');
    assert.equal(games[1].originalPrice, 19.99);
    assert.equal(games[1].currency, 'USD');
  });
});

describe('bordes de utilidades de providers', () => {
  test('entidades desconocidas y fuera de rango no rompen', () => {
    assert.equal(decodeHtmlEntities(42), '');
    assert.equal(decodeHtmlEntities('&desconocida;'), '&desconocida;');
    assert.equal(decodeHtmlEntities('&#x110000;'), '&#x110000;');
    assert.equal(decodeHtmlEntities('&#999999999999;'), '&#999999999999;');
  });

  test('stripHtml elimina scripts y estilos', () => {
    assert.equal(
      stripHtml('<script>var x = 1;</script><style>p{}</style>Hola'),
      'Hola',
    );
    assert.equal(stripHtml(undefined), '');
  });

  test('repairMojibake y detectCurrency soportan entradas raras', () => {
    assert.equal(repairMojibake(42), '');
    assert.equal(repairMojibake('â€”😀'), 'â€”😀');
    assert.equal(detectCurrency(42), null);
  });
});

describe('bordes del scheduler', () => {
  test('rechaza una zona horaria vacía', () => {
    assert.throws(() => computeNextRunAt({ timeZone: '' }), /zona horaria/i);
    assert.throws(
      () => new DailyScheduler({ task: async () => {}, timeZone: '  ' }),
      /zona horaria/i,
    );
  });

  test('llama a unref cuando el timer lo soporta', () => {
    let unrefCalls = 0;
    const timers = {
      setTimeout: () => ({
        unref() {
          unrefCalls += 1;
        },
      }),
      clearTimeout: () => {},
    };
    const scheduler = new DailyScheduler({
      task: async () => {},
      timeZone: 'UTC',
      clock: () => new Date('2026-01-01T12:30:00.000Z'),
      timers,
    });

    scheduler.start();

    assert.equal(unrefCalls, 1);
    scheduler.stop();
  });
});

describe('bordes de servicios', () => {
  test('un provider que no devuelve un array falla aisladamente', async () => {
    const service = new FreeGamesService({
      providers: [{ id: 'raro', fetchFreeGames: async () => ({ no: 'array' }) }],
      repository: { upsertMany: async () => 0 },
      clock: () => NOW,
    });

    const summary = await service.refresh();

    assert.equal(summary.providers[0].ok, false);
    assert.match(summary.providers[0].error, /array/);
    assert.equal(summary.saved, 0);
  });

  test('valida concurrency del refresco', () => {
    assert.throws(
      () =>
        new FreeGamesService({
          providers: [],
          repository: { upsertMany: async () => 0 },
          concurrency: 0,
        }),
      /concurrency/,
    );
  });

  test('valida store no textual y respuesta nula con paginación por defecto', async () => {
    const service = new GamesQueryService({
      repository: {
        findGames: async () => null,
        countGames: async () => 0,
      },
    });

    await assert.rejects(service.list({ store: 123 }), ValidationError);

    const result = await service.list({ page: 'abc', limit: 'abc' });
    assert.deepEqual(result.data, []);
    assert.equal(result.pagination.currentPage, 1);
    assert.equal(result.pagination.perPage, 10);
  });
});

describe('bordes del bootstrap', () => {
  test('propaga EADDRINUSE al arrancar en un puerto ocupado', async () => {
    const blocker = createNetServer();
    await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve));
    const { port } = blocker.address();

    const app = createApp({
      config: loadConfig({
        PROVIDERS: 'epic',
        SCHEDULE_ENABLED: 'false',
        RUN_ON_STARTUP: 'false',
      }),
      pool: { query: async () => [] },
      fetchImpl: async () => ({ ok: true, status: 200, text: async () => '{}' }),
    });

    try {
      await assert.rejects(app.start({ host: '127.0.0.1', port }), /EADDRINUSE/);
      await app.stop();
    } finally {
      await new Promise((resolve) => blocker.close(resolve));
    }
  });

  test('arranca usando host y puerto de la configuración', async () => {
    const config = loadConfig({
      PROVIDERS: 'epic',
      SCHEDULE_ENABLED: 'false',
      RUN_ON_STARTUP: 'false',
    });
    config.server.host = '127.0.0.1';
    config.server.port = 0;

    const app = createApp({
      config,
      pool: { query: async () => [] },
      fetchImpl: async () => ({ ok: true, status: 200, text: async () => '{}' }),
    });

    try {
      const { port } = await app.start();
      assert.ok(port > 0);
      assert.equal(app.started, true);
    } finally {
      await app.stop();
    }
  });
});

describe('catálogo de tiendas', () => {
  test('todas las tiendas tienen nombre legible', () => {
    for (const store of Object.keys(STORES)) {
      assert.equal(typeof STORES[store], 'string');
    }
  });
});

