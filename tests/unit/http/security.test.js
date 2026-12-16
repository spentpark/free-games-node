import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  SECURITY_HEADERS,
  applyNoStore,
  applyRequestId,
  applySecurityHeaders,
  attachTiming,
  createCors,
  createRateLimiter,
  getClientIp,
  readJsonBody,
} from '../../../src/http/security.js';
import { RequestError } from '../../../src/lib/errors.js';

function createResponse() {
  return {
    statusCode: 200,
    headers: {},
    headersSent: false,
    endCalls: 0,
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    end() {
      this.endCalls += 1;
    },
  };
}

function jsonRequest(payload, headers = {}) {
  const buffers = Array.isArray(payload) ? payload : [Buffer.from(JSON.stringify(payload))];
  return {
    headers: {
      'content-type': 'application/json',
      'content-length': String(buffers.reduce((total, buffer) => total + buffer.length, 0)),
      ...headers,
    },
    async *[Symbol.asyncIterator]() {
      for (const buffer of buffers) {
        yield buffer;
      }
    },
  };
}

describe('cabeceras de seguridad', () => {
  test('aplica las cabeceras estilo helmet', () => {
    const res = createResponse();

    applySecurityHeaders(res);

    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['x-frame-options'], 'SAMEORIGIN');
    assert.equal(res.headers['referrer-policy'], 'no-referrer');
    assert.match(res.headers['strict-transport-security'], /max-age=\d+/);
    assert.match(res.headers['content-security-policy'], /default-src 'self'/);
    assert.equal(res.headers['cross-origin-opener-policy'], 'same-origin');
    assert.equal(res.headers['cross-origin-resource-policy'], 'same-origin');
    assert.equal(res.headers['x-dns-prefetch-control'], 'off');
    assert.equal(res.headers['x-download-options'], 'noopen');
    assert.equal(res.headers['x-permitted-cross-domain-policies'], 'none');
    assert.equal(res.headers['x-xss-protection'], '0');
    assert.ok(SECURITY_HEADERS['X-Content-Type-Options']);
  });

  test('marca las respuestas de autenticación como no cacheadas', () => {
    const res = createResponse();

    applyNoStore(res);

    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.headers.pragma, 'no-cache');
  });
});

describe('applyRequestId', () => {
  test('reutiliza un X-Request-Id entrante válido', () => {
    const res = createResponse();

    const id = applyRequestId({ headers: { 'x-request-id': 'abc-123_ok' } }, res);

    assert.equal(id, 'abc-123_ok');
    assert.equal(res.headers['x-request-id'], 'abc-123_ok');
  });

  test('genera un UUID si el entrante es inválido o falta', () => {
    const res = createResponse();

    const id = applyRequestId({ headers: { 'x-request-id': 'con espacios' } }, res);

    assert.match(id, /^[0-9a-f-]{36}$/);
    assert.equal(res.headers['x-request-id'], id);
    assert.match(applyRequestId({ headers: {} }, createResponse()), /^[0-9a-f-]{36}$/);
  });
});

describe('attachTiming', () => {
  test('añade Server-Timing y X-Response-Time antes de finalizar', () => {
    const res = createResponse();
    const originalEnd = res.end;
    let endCalled = false;
    res.end = function patchedEnd(...args) {
      endCalled = true;
      return originalEnd.apply(this, args);
    };

    attachTiming(res);
    res.end();

    assert.equal(endCalled, true);
    assert.match(res.headers['server-timing'], /total;dur=\d+\.\d/);
    assert.match(res.headers['x-response-time'], /^\d+\.\dms$/);
  });
});

describe('createCors', () => {
  test('permite orígenes de la allowlist y los devuelve en la respuesta', () => {
    const cors = createCors({ origins: ['http://app.test'], nodeEnv: 'production' });
    const res = createResponse();

    const handled = cors.apply({ method: 'GET', headers: { origin: 'http://app.test' } }, res);

    assert.equal(handled, false);
    assert.equal(res.headers['access-control-allow-origin'], 'http://app.test');
    assert.equal(res.headers.vary, 'Origin');
  });

  test('rechaza orígenes desconocidos en producción', () => {
    const cors = createCors({ origins: ['http://app.test'], nodeEnv: 'production' });
    const res = createResponse();

    cors.apply({ method: 'GET', headers: { origin: 'http://malo.test' } }, res);

    assert.equal(res.headers['access-control-allow-origin'], undefined);
    assert.equal(res.headers.vary, 'Origin');
  });

  test('en desarrollo acepta localhost y 127.0.0.1 con cualquier puerto', () => {
    const cors = createCors({ origins: [], nodeEnv: 'development' });

    assert.equal(cors.isAllowed('http://localhost:5173'), true);
    assert.equal(cors.isAllowed('http://127.0.0.1:3003'), true);
    assert.equal(cors.isAllowed('http://192.168.1.5:3003'), false);
    assert.equal(cors.isAllowed(undefined), true);
  });

  test('responde el preflight OPTIONS con 204 y cabeceras CORS', () => {
    const cors = createCors({ origins: ['http://app.test'], nodeEnv: 'production' });
    const res = createResponse();

    const handled = cors.apply(
      { method: 'OPTIONS', headers: { origin: 'http://app.test' } },
      res,
    );

    assert.equal(handled, true);
    assert.equal(res.statusCode, 204);
    assert.equal(res.endCalls, 1);
    assert.match(res.headers['access-control-allow-methods'], /GET/);
    assert.match(res.headers['access-control-allow-headers'], /Authorization/);
    assert.match(res.headers['access-control-allow-headers'], /apikey/);
    assert.equal(res.headers['access-control-max-age'], '600');
  });

  test('el preflight de un origen no permitido no expone cabeceras CORS', () => {
    const cors = createCors({ origins: ['http://app.test'], nodeEnv: 'production' });
    const res = createResponse();

    cors.apply({ method: 'OPTIONS', headers: { origin: 'http://malo.test' } }, res);

    assert.equal(res.statusCode, 204);
    assert.equal(res.headers['access-control-allow-methods'], undefined);
  });
});

describe('getClientIp', () => {
  test('usa el socket por defecto', () => {
    assert.equal(getClientIp({ socket: { remoteAddress: '10.0.0.1' } }), '10.0.0.1');
  });

  test('usa X-Forwarded-For solo con trustProxy', () => {
    const req = { headers: { 'x-forwarded-for': '1.2.3.4, 10.0.0.1' }, socket: { remoteAddress: '10.0.0.1' } };

    assert.equal(getClientIp(req, true), '1.2.3.4');
    assert.equal(getClientIp(req, false), '10.0.0.1');
  });

  test('cae a unknown si no hay dirección', () => {
    assert.equal(getClientIp({ headers: {} }), 'unknown');
    assert.equal(getClientIp({ headers: {}, socket: {} }), 'unknown');
  });
});

describe('createRateLimiter', () => {
  test('permite hasta el máximo y luego bloquea dentro de la ventana', () => {
    let current = 0;
    const limiter = createRateLimiter({ windowMs: 1000, max: 2, now: () => current });

    const first = limiter.check('ip');
    const second = limiter.check('ip');
    const third = limiter.check('ip');

    assert.equal(first.allowed, true);
    assert.equal(second.allowed, true);
    assert.equal(third.allowed, false);
    assert.equal(third.remaining, 0);
    assert.equal(third.limit, 2);
    assert.equal(third.resetAfterSeconds, 1);

    current = 1001;
    assert.equal(limiter.check('ip').allowed, true);
  });

  test('aplica cabeceras RateLimit y Retry-After', () => {
    const limiter = createRateLimiter({ windowMs: 60000, max: 1, now: () => 1000 });
    limiter.check('ip');
    const result = limiter.check('ip');
    const res = createResponse();

    limiter.applyHeaders(res, result, { retryAfter: true });

    assert.equal(res.headers['ratelimit-limit'], '1');
    assert.equal(res.headers['ratelimit-remaining'], '0');
    assert.equal(res.headers['ratelimit-policy'], '1;w=60');
    assert.match(res.headers['ratelimit-reset'], /^\d+$/);
    assert.equal(res.headers['retry-after'], '60');
  });

  test('aísla los contadores por clave', () => {
    let current = 0;
    const limiter = createRateLimiter({ windowMs: 1000, max: 1, now: () => current });

    assert.equal(limiter.check('a').allowed, true);
    assert.equal(limiter.check('b').allowed, true);
    assert.equal(limiter.check('a').allowed, false);
  });
});

describe('readJsonBody', () => {
  test('parsea un cuerpo JSON de objeto', async () => {
    assert.deepEqual(
      await readJsonBody(jsonRequest({ username: 'admin', password: 'x' })),
      { username: 'admin', password: 'x' },
    );
  });

  test('devuelve {} para un cuerpo vacío', async () => {
    assert.deepEqual(
      await readJsonBody({ headers: {}, async *[Symbol.asyncIterator]() {} }),
      {},
    );
  });

  test('rechaza JSON inválido con 400', async () => {
    const req = {
      headers: {},
      async *[Symbol.asyncIterator]() {
        yield Buffer.from('{"username": ');
      },
    };

    await assert.rejects(readJsonBody(req), (error) => {
      assert.ok(error instanceof RequestError);
      assert.equal(error.status, 400);
      assert.equal(error.message, 'Petición inválida');
      return true;
    });
  });

  test('rechaza JSON que no es objeto (strict) con 400', async () => {
    for (const body of ['"texto"', '123', 'null', '[]']) {
      const req = {
        headers: {},
        async *[Symbol.asyncIterator]() {
          yield Buffer.from(body);
        },
      };
      await assert.rejects(readJsonBody(req), RequestError);
    }
  });

  test('rechaza cuerpos demasiado grandes por content-length o por stream', async () => {
    const byHeader = {
      headers: { 'content-length': '20000' },
      async *[Symbol.asyncIterator]() {
        yield Buffer.from('{}');
      },
    };
    await assert.rejects(readJsonBody(byHeader, { maxBytes: 10 }), (error) => {
      assert.equal(error.status, 413);
      return true;
    });

    const byStream = {
      headers: {},
      async *[Symbol.asyncIterator]() {
        yield Buffer.alloc(20, 0x20);
      },
    };
    await assert.rejects(readJsonBody(byStream, { maxBytes: 10 }), (error) => {
      assert.equal(error.status, 413);
      return true;
    });
  });
});
