import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';

import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';

const epicFixture = JSON.parse(
  readFileSync(fileURLToPath(new URL('../fixtures/epic.json', import.meta.url)), 'utf8'),
);
const NOW = new Date('2026-12-13T17:00:00.000Z');
const JWT_SECRET = 'secreto-de-test-con-mas-de-32-caracteres-1234';
const PASSWORD = 'test-password-123';
const PASSWORD_HASH = bcrypt.hashSync(PASSWORD, 4);

function createErrorTrackerSpy() {
  return {
    captures: [],
    checkIns: [],
    captureException(error, context) {
      this.captures.push({ error, context });
      return true;
    },
    log() {
      return true;
    },
    startCheckIn(slug, config) {
      this.checkIns.push({ type: 'start', slug, config });
      return 'check-in-1';
    },
    finishCheckIn(checkInId, status) {
      this.checkIns.push({ type: 'finish', checkInId, status });
      return true;
    },
  };
}

function authHeaders(token) {
  return { authorization: `Bearer ${token}` };
}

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

function createPool() {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (/COUNT\(\*\)/i.test(sql)) {
        return [{ total: 2 }];
      }
      if (/SELECT/i.test(sql)) {
        return [
          {
            id: 1,
            store: 'epic',
            external_id: 'epic-1',
            title: 'Juego',
            description: null,
            store_url: null,
            image_url: null,
            original_price: '0.00',
            sale_price: '0.00',
            currency: 'USD',
            starts_at: null,
            ends_at: null,
            fetched_at: '2026-12-13 17:00:00',
          },
        ];
      }
      return { affectedRows: params.length / 12 };
    },
  };
}

function createConfig(overrides = {}) {
  return {
    ...loadConfig({
      PROVIDERS: 'epic',
      EPIC_URL: 'https://epic.test/api',
      SCHEDULE_ENABLED: 'false',
      SCHEDULE_TIMEZONE: 'UTC',
      JWT_SECRET,
      AUTH_USERNAME: 'admin',
      AUTH_ROLE: 'admin',
      AUTH_PASSWORD_HASH: PASSWORD_HASH,
    }),
    ...overrides,
  };
}

async function startApp(options = {}) {
  const logger = options.logger ?? createLoggerSpy();
  const pool = options.pool ?? createPool();
  const errorTracker = options.errorTracker ?? createErrorTrackerSpy();
  const fetchImpl =
    options.fetchImpl ??
    (async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(epicFixture),
      headers: new Headers(),
    }));

  const app = createApp({
    config: options.config ?? createConfig(),
    logger,
    pool,
    fetchImpl,
    errorTracker,
    clock: () => NOW,
    ...(options.timers ? { timers: options.timers } : {}),
  });

  const { port } = await app.start({ host: '127.0.0.1', port: 0 });
  const token = app.authService.issueToken({ username: 'admin', role: 'admin' }).token;
  return { app, pool, logger, errorTracker, token, baseUrl: `http://127.0.0.1:${port}` };
}

describe('createApp', () => {
  test('arranca el servidor, siembra por startup y responde /health y /api/games', async () => {
    const { app, pool, baseUrl, token, errorTracker } = await startApp();
    try {
      const health = await fetch(`${baseUrl}/health`);
      assert.equal(health.status, 200);

      await app.startupRefresh;
      await app.scheduler.task();
      assert.deepEqual(
        errorTracker.checkIns.map((checkIn) => checkIn.type),
        ['start', 'finish'],
      );
      assert.equal(errorTracker.checkIns[1].status, 'ok');

      const unauthorized = await fetch(`${baseUrl}/api/games`);
      assert.equal(unauthorized.status, 401);

      const games = await fetch(`${baseUrl}/api/games`, { headers: authHeaders(token) });
      const body = await games.json();

      assert.equal(games.status, 200);
      assert.equal(body.data.length, 1);
      assert.equal(body.data[0].title, 'Juego');
      assert.equal(body.pagination.totalRecords, 2);

      assert.ok(pool.calls.some((call) => /INSERT INTO free_games/.test(call.sql)));
      assert.equal(app.started, true);
    } finally {
      await app.stop();
    }
  });

  test('permite iniciar sesión y consultar /api/auth/me', async () => {
    const { app, baseUrl } = await startApp();
    try {
      const login = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: PASSWORD }),
      });
      const session = await login.json();
      assert.equal(login.status, 200);

      const me = await fetch(`${baseUrl}/api/auth/me`, {
        headers: authHeaders(session.token),
      });
      assert.deepEqual(await me.json(), { username: 'admin', role: 'admin' });
    } finally {
      await app.stop();
    }
  });

  test('ejecuta un refresco manual por HTTP', async () => {
    const { app, baseUrl, token } = await startApp();
    try {
      await app.startupRefresh;
      const response = await fetch(`${baseUrl}/api/games/refresh`, {
        method: 'POST',
        headers: authHeaders(token),
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.ok, true);
      assert.equal(body.unique, 2);
    } finally {
      await app.stop();
    }
  });

  test('programa el scheduler cuando está habilitado y lo cancela al parar', async () => {
    const timers = {
      scheduled: [],
      setTimeout(callback, delay) {
        const handle = { callback, delay, cleared: false };
        this.scheduled.push(handle);
        return handle;
      },
      clearTimeout(handle) {
        handle.cleared = true;
      },
    };
    const config = createConfig();
    config.schedule.enabled = true;
    config.schedule.runOnStartup = false;

    const { app } = await startApp({ config, timers });
    try {
      assert.equal(timers.scheduled.length, 1);
      assert.equal(app.scheduler.nextRunAt.toISOString(), '2026-12-14T13:00:00.000Z');
    } finally {
      await app.stop();
    }
    assert.equal(timers.scheduled[0].cleared, true);
  });

  test('registra el fallo del refresco de arranque sin romper el servidor', async () => {
    const logger = createLoggerSpy();
    const errorTracker = createErrorTrackerSpy();
    const pool = createPool();
    pool.query = async (sql, params) => {
      if (/INSERT INTO free_games/.test(sql)) {
        throw new Error('MariaDB caída');
      }
      return [{ total: 0 }];
    };

    const { app, baseUrl } = await startApp({ logger, pool, errorTracker });
    try {
      await app.startupRefresh;
      assert.equal(logger.errors.length >= 1, true);
      assert.ok(
        errorTracker.captures.some((capture) => capture.context.source === 'startup-refresh'),
      );

      await assert.rejects(app.scheduler.task(), /MariaDB caída/);
      assert.ok(errorTracker.captures.some((capture) => capture.context.source === 'scheduler'));
      assert.deepEqual(
        errorTracker.checkIns.map((checkIn) => checkIn.type),
        ['start', 'finish'],
      );
      assert.equal(errorTracker.checkIns[1].status, 'error');

      const health = await fetch(`${baseUrl}/health`);
      assert.equal(health.status, 200);
    } finally {
      await app.stop();
    }
  });

  test('no arranca dos veces', async () => {
    const { app } = await startApp();
    try {
      await assert.rejects(app.start({ port: 0 }), /ya está iniciada/);
    } finally {
      await app.stop();
    }
  });

  test('stop es seguro si la aplicación no arrancó', async () => {
    const app = createApp({ config: createConfig(), pool: createPool(), fetchImpl: async () => ({}) });
    await app.stop();
    assert.equal(app.started, false);
  });

  test('valida el pool de MariaDB', () => {
    assert.throws(() => createApp({ config: createConfig() }), /pool/i);
  });
});

