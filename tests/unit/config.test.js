import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  loadConfig,
  DEFAULT_ENDPOINTS,
  ALL_PROVIDER_IDS,
  DEFAULT_CORS_ORIGINS,
  JSON_BODY_LIMIT_BYTES,
} from '../../src/config.js';
import { ConfigError } from '../../src/lib/errors.js';

const PROD_SECRET = 'secreto-de-produccion-con-mas-de-32-caracteres';
const PASSWORD_HASH = '$2b$04$abcdefghijklmnopqrstuuJ5YQ0Qh1n6v7w8x9y0z1a2b3c4d5e6f';

describe('loadConfig', () => {
  test('aplica los valores por defecto cuando el entorno está vacío', () => {
    const config = loadConfig({});

    assert.equal(config.nodeEnv, 'development');
    assert.equal(config.logLevel, 'info');
    assert.deepEqual(config.server, { host: '0.0.0.0', port: 3000 });
    assert.deepEqual(config.db, {
      host: '127.0.0.1',
      port: 3306,
      user: 'freegames',
      password: '',
      database: 'game',
      connectionLimit: 5,
      connectTimeout: 20000,
    });
    assert.deepEqual(config.schedule, {
      enabled: true,
      hour: 13,
      minute: 0,
      timeZone: 'America/Santiago',
      runOnStartup: true,
    });
    assert.deepEqual(config.providers, ALL_PROVIDER_IDS);
    assert.deepEqual(config.auth, {
      jwtSecret: '',
      jwtExpiresIn: '1h',
      jwtIssuer: 'rss-game-node',
      jwtAudience: 'rss-game-node-api',
      username: 'admin',
      role: 'admin',
      passwordHash: '',
      configured: false,
    });
    assert.deepEqual(config.security, {
      corsOrigins: [...DEFAULT_CORS_ORIGINS],
      trustProxy: false,
      jsonBodyLimitBytes: JSON_BODY_LIMIT_BYTES,
      rateLimit: {
        apiWindowMs: 900000,
        apiMax: 300,
        authWindowMs: 900000,
        authMax: 5,
      },
    });
    assert.deepEqual(config.sentry, {
      dsn: '',
      enabled: false,
      environment: 'development',
      release: null,
      tracesSampleRate: 0,
      debug: false,
    });
    assert.deepEqual(config.http, { timeoutMs: 15000, retries: 2 });
    assert.deepEqual(config.endpoints, DEFAULT_ENDPOINTS);
  });

  test('respeta las variables de entorno válidas', () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      LOG_LEVEL: 'warn',
      HOST: '127.0.0.1',
      PORT: '8080',
      DB_HOST: 'db.internal',
      DB_PORT: '3307',
      DB_USER: 'app',
      DB_PASSWORD: 'secret',
      DB_NAME: 'games_test',
      DB_CONNECTION_LIMIT: '10',
      DB_CONNECT_TIMEOUT_MS: '20000',
      SCHEDULE_ENABLED: 'false',
      SCHEDULE_HOUR: '14',
      SCHEDULE_MINUTE: '30',
      SCHEDULE_TIMEZONE: 'UTC',
      RUN_ON_STARTUP: 'false',
      PROVIDERS: 'epic, amazon,epic',
      HTTP_TIMEOUT_MS: '5000',
      HTTP_RETRIES: '0',
      JWT_SECRET: PROD_SECRET,
      JWT_EXPIRES_IN: '2h',
      JWT_ISSUER: 'issuer-test',
      JWT_AUDIENCE: 'audience-test',
      AUTH_USERNAME: 'servicio',
      AUTH_ROLE: 'admin',
      AUTH_PASSWORD_HASH: PASSWORD_HASH,
      CORS_ORIGINS: 'http://a.test, https://b.test/',
      TRUST_PROXY: 'true',
      API_RATE_LIMIT_WINDOW_MS: '60000',
      API_RATE_LIMIT_MAX: '50',
      AUTH_RATE_LIMIT_WINDOW_MS: '120000',
      AUTH_RATE_LIMIT_MAX: '3',
      SENTRY_DSN: 'https://0123456789abcdef0123456789abcdef@o1.ingest.sentry.io/42',
      SENTRY_ENVIRONMENT: 'staging',
      SENTRY_RELEASE: 'free-games-node@1.2.3',
      SENTRY_TRACES_SAMPLE_RATE: '0.25',
      SENTRY_DEBUG: 'true',
    });

    assert.equal(config.nodeEnv, 'production');
    assert.equal(config.logLevel, 'warn');
    assert.deepEqual(config.server, { host: '127.0.0.1', port: 8080 });
    assert.deepEqual(config.db, {
      host: 'db.internal',
      port: 3307,
      user: 'app',
      password: 'secret',
      database: 'games_test',
      connectionLimit: 10,
      connectTimeout: 20000,
    });
    assert.deepEqual(config.schedule, {
      enabled: false,
      hour: 14,
      minute: 30,
      timeZone: 'UTC',
      runOnStartup: false,
    });
    assert.deepEqual(config.providers, ['epic', 'amazon']);
    assert.deepEqual(config.auth, {
      jwtSecret: PROD_SECRET,
      jwtExpiresIn: '2h',
      jwtIssuer: 'issuer-test',
      jwtAudience: 'audience-test',
      username: 'servicio',
      role: 'admin',
      passwordHash: PASSWORD_HASH,
      configured: true,
    });
    assert.deepEqual(config.security, {
      corsOrigins: ['http://a.test', 'https://b.test'],
      trustProxy: true,
      jsonBodyLimitBytes: JSON_BODY_LIMIT_BYTES,
      rateLimit: {
        apiWindowMs: 60000,
        apiMax: 50,
        authWindowMs: 120000,
        authMax: 3,
      },
    });
    assert.deepEqual(config.sentry, {
      dsn: 'https://0123456789abcdef0123456789abcdef@o1.ingest.sentry.io/42',
      enabled: true,
      environment: 'staging',
      release: 'free-games-node@1.2.3',
      tracesSampleRate: 0.25,
      debug: true,
    });
    assert.deepEqual(config.http, { timeoutMs: 5000, retries: 0 });
  });

  test('en desarrollo permite arrancar sin JWT configurado (login deshabilitado)', () => {
    const config = loadConfig({ JWT_SECRET: 'corto', AUTH_PASSWORD_HASH: '' });
    assert.equal(config.auth.configured, false);
    assert.equal(config.auth.jwtSecret, 'corto');
  });

  test('en producción falla cerrado si falta JWT_SECRET', () => {
    assert.throws(() => loadConfig({ NODE_ENV: 'production' }), (error) => {
      assert.ok(error instanceof ConfigError);
      assert.equal(error.field, 'JWT_SECRET');
      return true;
    });
  });

  test('en producción falla cerrado si falta AUTH_PASSWORD_HASH', () => {
    assert.throws(
      () => loadConfig({ NODE_ENV: 'production', JWT_SECRET: PROD_SECRET }),
      (error) => {
        assert.ok(error instanceof ConfigError);
        assert.equal(error.field, 'AUTH_PASSWORD_HASH');
        return true;
      },
    );
  });

  test('en producción exige un secreto de al menos 32 caracteres', () => {
    assert.throws(
      () =>
        loadConfig({
          NODE_ENV: 'production',
          JWT_SECRET: 'corto',
          AUTH_PASSWORD_HASH: PASSWORD_HASH,
        }),
      (error) => {
        assert.ok(error instanceof ConfigError);
        assert.equal(error.field, 'JWT_SECRET');
        return true;
      },
    );
  });

  test('permite sobreescribir los endpoints de las fuentes', () => {
    const config = loadConfig({
      EPIC_URL: 'https://example.test/epic',
      GAMERPOWER_URL: 'https://example.test/gp',
      LOOTSCRAPER_AMAZON_URL: 'https://example.test/amazon.xml',
    });

    assert.equal(config.endpoints.epic, 'https://example.test/epic');
    assert.equal(config.endpoints.gamerpower, 'https://example.test/gp');
    assert.equal(config.endpoints.amazonFeed, 'https://example.test/amazon.xml');
    assert.equal(config.endpoints.steam, DEFAULT_ENDPOINTS.steam);
  });

  test('rechaza un puerto no numérico', () => {
    assert.throws(() => loadConfig({ PORT: 'noventa' }), (error) => {
      assert.ok(error instanceof ConfigError);
      assert.equal(error.field, 'PORT');
      return true;
    });
  });

  test('rechaza un puerto fuera de rango', () => {
    for (const port of ['0', '65536', '-1']) {
      assert.throws(() => loadConfig({ PORT: port }), ConfigError);
    }
  });

  test('rechaza horas y minutos fuera de rango', () => {
    assert.throws(() => loadConfig({ SCHEDULE_HOUR: '24' }), ConfigError);
    assert.throws(() => loadConfig({ SCHEDULE_MINUTE: '60' }), ConfigError);
    assert.throws(() => loadConfig({ SCHEDULE_HOUR: '-1' }), ConfigError);
  });

  test('rechaza una zona horaria IANA inválida', () => {
    assert.throws(() => loadConfig({ SCHEDULE_TIMEZONE: 'Marte/Olympus' }), (error) => {
      assert.ok(error instanceof ConfigError);
      assert.equal(error.field, 'SCHEDULE_TIMEZONE');
      return true;
    });
  });

  test('rechaza booleanos desconocidos', () => {
    assert.throws(() => loadConfig({ SCHEDULE_ENABLED: 'maybe' }), ConfigError);
    assert.throws(() => loadConfig({ RUN_ON_STARTUP: '2' }), ConfigError);
    assert.throws(() => loadConfig({ TRUST_PROXY: 'quizá' }), ConfigError);
  });

  test('rechaza providers desconocidos', () => {
    assert.throws(() => loadConfig({ PROVIDERS: 'epic,origin' }), (error) => {
      assert.ok(error instanceof ConfigError);
      assert.equal(error.field, 'PROVIDERS');
      return true;
    });
  });

  test('rechaza una lista de providers vacía', () => {
    assert.throws(() => loadConfig({ PROVIDERS: '  ,  ' }), ConfigError);
  });

  test('rechaza un nombre de base de datos inseguro', () => {
    assert.throws(() => loadConfig({ DB_NAME: 'game; DROP DATABASE game' }), ConfigError);
  });

  test('rechaza un connectTimeout de BD fuera de rango', () => {
    assert.throws(() => loadConfig({ DB_CONNECT_TIMEOUT_MS: '999' }), ConfigError);
    assert.throws(() => loadConfig({ DB_CONNECT_TIMEOUT_MS: '60001' }), ConfigError);
    assert.throws(() => loadConfig({ DB_CONNECT_TIMEOUT_MS: 'abc' }), ConfigError);
  });

  test('la allowlist CORS por defecto incluye los frontends del holding', () => {
    for (const origin of [
      'http://localhost:4200',
      'http://192.168.1.82:4200',
      'http://200.83.105.123:4200',
      'http://192.168.1.82:4300',
      'http://200.83.105.123:4300',
    ]) {
      assert.ok(DEFAULT_CORS_ORIGINS.includes(origin), `falta ${origin}`);
    }
  });

  test('rechaza orígenes CORS inválidos o vacíos', () => {
    assert.throws(() => loadConfig({ CORS_ORIGINS: 'no-es-url' }), (error) => {
      assert.ok(error instanceof ConfigError);
      assert.equal(error.field, 'CORS_ORIGINS');
      return true;
    });
    assert.throws(() => loadConfig({ CORS_ORIGINS: '*,http://a.test' }), ConfigError);
    assert.throws(() => loadConfig({ CORS_ORIGINS: 'ftp://a.test' }), ConfigError);
    assert.throws(() => loadConfig({ CORS_ORIGINS: ' , ' }), ConfigError);
  });

  test('rechaza límites de rate limiting fuera de rango', () => {
    assert.throws(() => loadConfig({ API_RATE_LIMIT_MAX: '0' }), ConfigError);
    assert.throws(() => loadConfig({ API_RATE_LIMIT_WINDOW_MS: '10' }), ConfigError);
    assert.throws(() => loadConfig({ AUTH_RATE_LIMIT_MAX: '-1' }), ConfigError);
  });

  test('Sentry queda deshabilitado sin DSN o con SENTRY_ENABLED=false', () => {
    assert.equal(loadConfig({}).sentry.enabled, false);
    assert.equal(
      loadConfig({
        SENTRY_DSN: 'https://0123456789abcdef0123456789abcdef@example.test/1',
        SENTRY_ENABLED: 'false',
      }).sentry.enabled,
      false,
    );
  });

  test('rechaza un DSN de Sentry inválido', () => {
    for (const dsn of [
      'no-es-url',
      'ftp://public@example.test/1',
      'https://public-key@example.test/1',
      'https://public@example.test/no-numerico',
    ]) {
      assert.throws(() => loadConfig({ SENTRY_DSN: dsn }), (error) => {
        assert.ok(error instanceof ConfigError);
        assert.equal(error.field, 'SENTRY_DSN');
        return true;
      });
    }
  });

  test('rechaza un tracesSampleRate fuera de [0, 1]', () => {
    for (const rate of ['-0.1', '1.1', 'abc']) {
      assert.throws(
        () => loadConfig({ SENTRY_TRACES_SAMPLE_RATE: rate }),
        (error) => {
          assert.ok(error instanceof ConfigError);
          assert.equal(error.field, 'SENTRY_TRACES_SAMPLE_RATE');
          return true;
        },
      );
    }
  });

  test('rechaza timeouts y reintentos fuera de rango', () => {
    assert.throws(() => loadConfig({ HTTP_TIMEOUT_MS: '0' }), ConfigError);
    assert.throws(() => loadConfig({ HTTP_TIMEOUT_MS: '999999' }), ConfigError);
    assert.throws(() => loadConfig({ HTTP_RETRIES: '-1' }), ConfigError);
    assert.throws(() => loadConfig({ HTTP_RETRIES: '20' }), ConfigError);
  });

  test('rechaza URLs inválidas', () => {
    assert.throws(() => loadConfig({ EPIC_URL: 'no-es-una-url' }), ConfigError);
    assert.throws(() => loadConfig({ STEAM_URL: 'ftp://example.test/file' }), ConfigError);
  });

  test('rechaza un nivel de log desconocido', () => {
    assert.throws(() => loadConfig({ LOG_LEVEL: 'verbose' }), ConfigError);
  });
});
