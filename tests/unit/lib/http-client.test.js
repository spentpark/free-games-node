import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createHttpClient } from '../../../src/lib/http-client.js';
import { HttpError } from '../../../src/lib/errors.js';

/**
 * Crea una respuesta HTTP falsa compatible con fetch.
 */
function response(status, body, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    text: async () => body,
  };
}

function createLoggerSpy() {
  return {
    warnings: [],
    warn(message, fields) {
      this.warnings.push({ message, fields });
    },
  };
}

describe('createHttpClient', () => {
  test('getJson devuelve el JSON parseado y envía cabeceras por defecto', async () => {
    const calls = [];
    const client = createHttpClient({
      fetchImpl: async (url, options) => {
        calls.push({ url, options });
        return response(200, '{"ok":true}', { 'content-type': 'application/json' });
      },
      retries: 0,
    });

    const data = await client.getJson('https://example.test/api');

    assert.deepEqual(data, { ok: true });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://example.test/api');
    assert.equal(calls[0].options.headers['user-agent'], 'free-games-node/1.0');
    assert.equal(calls[0].options.headers.accept, 'application/json');
    assert.equal(calls[0].options.method, 'GET');
  });

  test('getText devuelve texto y respeta cabeceras personalizadas', async () => {
    let received;
    const client = createHttpClient({
      fetchImpl: async (url, options) => {
        received = options;
        return response(200, '<html>hola</html>', { 'content-type': 'text/html' });
      },
      retries: 0,
    });

    const text = await client.getText('https://example.test/page', {
      headers: { 'accept-language': 'es-CL', accept: 'text/html' },
    });

    assert.equal(text, '<html>hola</html>');
    assert.equal(received.headers['accept-language'], 'es-CL');
    assert.equal(received.headers.accept, 'text/html');
  });

  test('reintenta ante códigos 5xx y termina devolviendo la respuesta válida', async () => {
    let attempts = 0;
    const sleeps = [];
    const logger = createLoggerSpy();
    const client = createHttpClient({
      fetchImpl: async () => {
        attempts += 1;
        return attempts === 1 ? response(503, 'unavailable') : response(200, '{"ok":1}');
      },
      retries: 2,
      retryDelayMs: 10,
      sleep: async (ms) => sleeps.push(ms),
      logger,
    });

    const data = await client.getJson('https://example.test/api');

    assert.deepEqual(data, { ok: 1 });
    assert.equal(attempts, 2);
    assert.deepEqual(sleeps, [10]);
    assert.equal(logger.warnings.length, 1);
    assert.equal(logger.warnings[0].fields.attempt, 1);
  });

  test('reintenta ante errores de red y termina devolviendo la respuesta válida', async () => {
    let attempts = 0;
    const client = createHttpClient({
      fetchImpl: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error('ECONNRESET');
        }
        return response(200, '{"ok":true}');
      },
      retries: 1,
      retryDelayMs: 1,
      sleep: async () => {},
    });

    assert.deepEqual(await client.getJson('https://example.test/api'), { ok: true });
    assert.equal(attempts, 2);
  });

  test('no reintenta errores 4xx', async () => {
    let attempts = 0;
    const client = createHttpClient({
      fetchImpl: async () => {
        attempts += 1;
        return response(404, 'not found');
      },
      retries: 3,
      sleep: async () => {},
    });

    await assert.rejects(client.getText('https://example.test/missing'), (error) => {
      assert.ok(error instanceof HttpError);
      assert.equal(error.status, 404);
      assert.equal(error.retryable, false);
      assert.equal(error.body, 'not found');
      return true;
    });
    assert.equal(attempts, 1);
  });

  test('reintenta 429 y agota los intentos', async () => {
    let attempts = 0;
    const client = createHttpClient({
      fetchImpl: async () => {
        attempts += 1;
        return response(429, 'rate limited');
      },
      retries: 2,
      retryDelayMs: 1,
      sleep: async () => {},
    });

    await assert.rejects(client.getText('https://example.test/api'), (error) => {
      assert.ok(error instanceof HttpError);
      assert.equal(error.status, 429);
      assert.equal(error.retryable, true);
      return true;
    });
    assert.equal(attempts, 3);
  });

  test('lanza HttpError INVALID_JSON si el cuerpo no es JSON', async () => {
    let attempts = 0;
    const client = createHttpClient({
      fetchImpl: async () => {
        attempts += 1;
        return response(200, 'esto no es json');
      },
      retries: 2,
    });

    await assert.rejects(client.getJson('https://example.test/api'), (error) => {
      assert.ok(error instanceof HttpError);
      assert.equal(error.code, 'INVALID_JSON');
      return true;
    });
    assert.equal(attempts, 1);
  });

  test('convierte un timeout en HttpError HTTP_TIMEOUT y no reintenta si no quedan intentos', async () => {
    const client = createHttpClient({
      fetchImpl: (_url, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            const error = new Error('The operation was aborted');
            error.name = 'AbortError';
            reject(error);
          });
        }),
      timeoutMs: 5,
      retries: 0,
      sleep: async () => {},
    });

    await assert.rejects(client.getText('https://example.test/slow'), (error) => {
      assert.ok(error instanceof HttpError);
      assert.equal(error.code, 'HTTP_TIMEOUT');
      assert.equal(error.retryable, true);
      return true;
    });
  });

  test('propaga status, url y cuerpo truncado en HttpError', async () => {
    const client = createHttpClient({
      fetchImpl: async () => response(500, 'x'.repeat(2000)),
      retries: 0,
    });

    await assert.rejects(client.getText('https://example.test/api'), (error) => {
      assert.equal(error.status, 500);
      assert.equal(error.url, 'https://example.test/api');
      assert.equal(error.body.length, 500);
      return true;
    });
  });

  test('usa el fetch global cuando no se inyecta uno', () => {
    const client = createHttpClient();
    assert.equal(typeof client.getJson, 'function');
    assert.equal(typeof client.getText, 'function');
    assert.equal(typeof client.request, 'function');
  });
});
