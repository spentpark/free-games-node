import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { loadConfig, DEFAULT_ENDPOINTS, ALL_PROVIDER_IDS } from '../../src/config.js';
import { ConfigError } from '../../src/lib/errors.js';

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
    });
    assert.deepEqual(config.schedule, {
      enabled: true,
      hour: 13,
      minute: 0,
      timeZone: 'America/Santiago',
      runOnStartup: true,
    });
    assert.deepEqual(config.providers, ALL_PROVIDER_IDS);
    assert.equal(config.refreshToken, null);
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
      SCHEDULE_ENABLED: 'false',
      SCHEDULE_HOUR: '14',
      SCHEDULE_MINUTE: '30',
      SCHEDULE_TIMEZONE: 'UTC',
      RUN_ON_STARTUP: 'false',
      PROVIDERS: 'epic, amazon,epic',
      HTTP_TIMEOUT_MS: '5000',
      HTTP_RETRIES: '0',
      REFRESH_TOKEN: '  token-123  ',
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
    });
    assert.deepEqual(config.schedule, {
      enabled: false,
      hour: 14,
      minute: 30,
      timeZone: 'UTC',
      runOnStartup: false,
    });
    assert.deepEqual(config.providers, ['epic', 'amazon']);
    assert.equal(config.refreshToken, 'token-123');
    assert.deepEqual(config.http, { timeoutMs: 5000, retries: 0 });
  });

  test('trata los tokens vacíos como ausentes', () => {
    assert.equal(loadConfig({ REFRESH_TOKEN: '   ' }).refreshToken, null);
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
