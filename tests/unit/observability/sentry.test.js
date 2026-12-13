import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  NOOP_ERROR_TRACKER,
  createErrorTracker,
  sanitizeSentryEvent,
} from '../../../src/observability/sentry.js';

const SENTRY_CONFIG = {
  dsn: 'https://public-key@o1.ingest.sentry.io/42',
  enabled: true,
  environment: 'test',
  release: 'free-games-node@1.0.0',
  tracesSampleRate: 0,
  debug: false,
};

function createLoggerSpy() {
  return {
    infos: [],
    warns: [],
    info(message, fields) {
      this.infos.push({ message, fields });
    },
    warn(message, fields) {
      this.warns.push({ message, fields });
    },
  };
}

function createFakeSentry() {
  const calls = {
    init: [],
    scopes: [],
    captured: [],
    close: [],
    logs: [],
    checkIns: [],
  };

  const fakeScope = {
    tags: {},
    extras: {},
    setTag(name, value) {
      this.tags[name] = value;
    },
    setExtra(name, value) {
      this.extras[name] = value;
    },
  };

  return {
    calls,
    logger: {
      info(message, attributes) {
        calls.logs.push({ level: 'info', message, attributes });
      },
      error(message, attributes) {
        calls.logs.push({ level: 'error', message, attributes });
      },
    },
    init(options) {
      calls.init.push(options);
    },
    withScope(callback) {
      calls.scopes.push(fakeScope);
      callback(fakeScope);
    },
    captureException(error) {
      calls.captured.push(error);
    },
    captureCheckIn(checkIn, monitorConfig) {
      calls.checkIns.push({ checkIn, monitorConfig });
      return checkIn.status === 'in_progress' ? 'check-in-1' : undefined;
    },
    async close(timeoutMs) {
      calls.close.push(timeoutMs);
      return true;
    },
    scope: fakeScope,
  };
}

function createTracker({ config = SENTRY_CONFIG, sentry = createFakeSentry(), logger = createLoggerSpy() } = {}) {
  return {
    tracker: createErrorTracker({ config: { sentry: config }, sentry, logger }),
    sentry,
    logger,
  };
}

describe('sanitizeSentryEvent', () => {
  test('elimina cabeceras sensibles del evento', () => {
    const event = {
      request: {
        headers: {
          authorization: 'Bearer secreto',
          cookie: 'session=abc',
          'set-cookie': 'session=abc',
          'x-api-key': 'key',
          'proxy-authorization': 'Basic x',
          'content-type': 'application/json',
        },
      },
    };

    const sanitized = sanitizeSentryEvent(event);

    assert.deepEqual(sanitized.request.headers, { 'content-type': 'application/json' });
  });

  test('tolera eventos sin request o inválidos', () => {
    assert.equal(sanitizeSentryEvent(undefined), undefined);
    assert.deepEqual(sanitizeSentryEvent({}), {});
    assert.deepEqual(sanitizeSentryEvent({ request: {} }), { request: {} });
  });
});

describe('createErrorTracker', () => {
  test('exige la configuración', () => {
    assert.throws(() => createErrorTracker(), /config/i);
  });

  test('sin DSN queda deshabilitado y no toca Sentry', () => {
    const { tracker, sentry, logger } = createTracker({
      config: { ...SENTRY_CONFIG, dsn: '', enabled: false },
    });

    assert.equal(tracker.init(), false);
    assert.equal(tracker.captureException(new Error('x')), false);
    assert.equal(sentry.calls.init.length, 0);
    assert.equal(sentry.calls.captured.length, 0);
    assert.equal(logger.infos.length, 1);
    return tracker.close().then((closed) => assert.equal(closed, true));
  });

  test('inicializa Sentry con DSN, entorno, release y filtro de PII', () => {
    const { tracker, sentry, logger } = createTracker();

    assert.equal(tracker.init(), true);
    assert.equal(tracker.enabled, true);
    assert.equal(sentry.calls.init.length, 1);
    const options = sentry.calls.init[0];
    assert.equal(options.dsn, SENTRY_CONFIG.dsn);
    assert.equal(options.environment, 'test');
    assert.equal(options.release, 'free-games-node@1.0.0');
    assert.equal(options.tracesSampleRate, 0);
    assert.equal(options.sendDefaultPii, false);
    assert.equal(typeof options.beforeSend, 'function');
    assert.deepEqual(options.initialScope, { tags: { service: 'free-games-node' } });
    assert.equal(logger.infos.length, 1);
  });

  test('respeta SENTRY_ENABLED=false aunque haya DSN', () => {
    const { tracker, sentry } = createTracker({
      config: { ...SENTRY_CONFIG, enabled: false },
    });

    assert.equal(tracker.init(), false);
    assert.equal(sentry.calls.init.length, 0);
  });

  test('captura excepciones con tags y contexto sanitizado', () => {
    const { tracker, sentry } = createTracker();
    tracker.init();
    const error = new Error('boom');

    const captured = tracker.captureException(error, {
      requestId: 'req-1',
      method: 'POST',
      path: '/api/games/refresh',
      status: 500,
      source: 'http',
      durationMs: 12,
      authorization: 'Bearer no-debe-ir',
      nested: { secreto: true },
    });

    assert.equal(captured, true);
    assert.deepEqual(sentry.calls.captured, [error]);
    assert.deepEqual(sentry.scope.tags, {
      request_id: 'req-1',
      'http.method': 'POST',
      'http.path': '/api/games/refresh',
      'http.status_code': '500',
      source: 'http',
    });
    assert.deepEqual(sentry.scope.extras.context, {
      requestId: 'req-1',
      method: 'POST',
      path: '/api/games/refresh',
      status: 500,
      source: 'http',
      durationMs: 12,
    });
  });

  test('no captura nada antes de inicializar', () => {
    const { tracker, sentry } = createTracker();

    assert.equal(tracker.captureException(new Error('x')), false);
    assert.equal(sentry.calls.captured.length, 0);
  });

  test('envía logs escalares solo cuando está inicializado', () => {
    const { tracker, sentry } = createTracker();

    assert.equal(tracker.log('info', 'antes'), false);

    tracker.init();
    const sent = tracker.log('info', 'refresco completado', {
      providers: 8,
      requestId: 'req-1',
      authorization: 'Bearer no-debe-ir',
      nested: { secreto: true },
    });

    assert.equal(sent, true);
    assert.deepEqual(sentry.calls.logs, [
      {
        level: 'info',
        message: 'refresco completado',
        attributes: { requestId: 'req-1' },
      },
    ]);
    assert.equal(tracker.log('nivel-invalido', 'x'), false);
  });

  test('inicia y cierra check-ins de cron monitoring', () => {
    const { tracker, sentry } = createTracker();
    tracker.init();
    const monitorConfig = {
      schedule: { type: 'crontab', value: '0 13 * * *' },
      timezone: 'America/Santiago',
    };

    const checkInId = tracker.startCheckIn('free-games-refresh', monitorConfig);
    assert.equal(checkInId, 'check-in-1');
    assert.deepEqual(sentry.calls.checkIns[0], {
      checkIn: { monitorSlug: 'free-games-refresh', status: 'in_progress' },
      monitorConfig,
    });

    assert.equal(tracker.finishCheckIn(checkInId, 'ok'), true);
    assert.deepEqual(sentry.calls.checkIns[1], {
      checkIn: { checkInId: 'check-in-1', status: 'ok' },
      monitorConfig: undefined,
    });

    assert.equal(tracker.finishCheckIn(null, 'ok'), false);
  });

  test('los fallos de logs y check-ins no rompen la app', () => {
    const sentry = createFakeSentry();
    sentry.logger.info = () => {
      throw new Error('logger roto');
    };
    sentry.captureCheckIn = () => {
      throw new Error('check-in roto');
    };
    const logger = createLoggerSpy();
    const tracker = createErrorTracker({ config: { sentry: SENTRY_CONFIG }, sentry, logger });
    tracker.init();

    assert.equal(tracker.log('info', 'x'), false);
    assert.equal(tracker.startCheckIn('free-games-refresh', {}), null);
    assert.equal(tracker.finishCheckIn('check-in-1', 'ok'), false);
    assert.equal(logger.warns.length, 3);
  });

  test('un fallo de Sentry.init no rompe la app', () => {
    const sentry = createFakeSentry();
    sentry.init = () => {
      throw new Error('DSN inválido');
    };
    const logger = createLoggerSpy();
    const tracker = createErrorTracker({ config: { sentry: SENTRY_CONFIG }, sentry, logger });

    assert.equal(tracker.init(), false);
    assert.equal(tracker.enabled, false);
    assert.equal(logger.warns.length, 1);
    assert.equal(tracker.captureException(new Error('x')), false);
  });

  test('un fallo al capturar se registra y no propaga', () => {
    const sentry = createFakeSentry();
    sentry.withScope = () => {
      throw new Error('scope roto');
    };
    const logger = createLoggerSpy();
    const tracker = createErrorTracker({ config: { sentry: SENTRY_CONFIG }, sentry, logger });
    tracker.init();

    assert.equal(tracker.captureException(new Error('x')), false);
    assert.equal(logger.warns.length, 1);
  });

  test('close cierra Sentry una vez y tolera errores', async () => {
    const sentry = createFakeSentry();
    const tracker = createErrorTracker({ config: { sentry: SENTRY_CONFIG }, sentry });
    tracker.init();

    assert.equal(await tracker.close(1500), true);
    assert.deepEqual(sentry.calls.close, [1500]);
    assert.equal(await tracker.close(), true);
    assert.deepEqual(sentry.calls.close, [1500]);

    const failingSentry = createFakeSentry();
    failingSentry.close = async () => {
      throw new Error('no se pudo cerrar');
    };
    const logger = createLoggerSpy();
    const failingTracker = createErrorTracker({
      config: { sentry: SENTRY_CONFIG },
      sentry: failingSentry,
      logger,
    });
    failingTracker.init();

    assert.equal(await failingTracker.close(), false);
    assert.equal(logger.warns.length, 1);
  });
});

describe('NOOP_ERROR_TRACKER', () => {
  test('implementa la interfaz sin efectos', async () => {
    assert.equal(NOOP_ERROR_TRACKER.init(), false);
    assert.equal(NOOP_ERROR_TRACKER.captureException(new Error('x')), false);
    assert.equal(NOOP_ERROR_TRACKER.log('info', 'x'), false);
    assert.equal(NOOP_ERROR_TRACKER.startCheckIn('x', {}), null);
    assert.equal(NOOP_ERROR_TRACKER.finishCheckIn('x', 'ok'), false);
    assert.equal(await NOOP_ERROR_TRACKER.close(), true);
    assert.equal(NOOP_ERROR_TRACKER.enabled, false);
  });
});
