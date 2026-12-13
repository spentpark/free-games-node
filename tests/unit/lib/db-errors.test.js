import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  DB_UNAVAILABLE_CODES,
  QUERY_TIMEOUT_CODES,
  QUERY_TIMEOUT_MESSAGE,
  RETRY_AFTER_SECONDS,
  SERVICE_UNAVAILABLE_MESSAGE,
  isDatabaseUnavailable,
  isQueryTimeout,
} from '../../../src/lib/db-errors.js';

describe('clasificación de errores de MariaDB', () => {
  test('detecta caída de base de datos por código', () => {
    for (const code of ['ECONNREFUSED', 'ETIMEDOUT', 'ER_ACCESS_DENIED_ERROR', 'PROTOCOL_CONNECTION_LOST']) {
      assert.equal(isDatabaseUnavailable({ code }), true, code);
    }
    assert.ok(DB_UNAVAILABLE_CODES.has('POOL_CLOSED'));
  });

  test('detecta errores fatales de protocolo', () => {
    assert.equal(isDatabaseUnavailable({ code: 'PROTOCOL_PACKETS_OUT_OF_ORDER', fatal: true }), true);
    assert.equal(isDatabaseUnavailable({ code: 'ER_UNKNOWN_ERROR', fatal: true }), true);
    assert.equal(isDatabaseUnavailable({ code: 'ER_BAD_FIELD_ERROR', fatal: false }), false);
  });

  test('no clasifica errores SQL normales como caída', () => {
    assert.equal(isDatabaseUnavailable({ code: 'ER_DUP_ENTRY' }), false);
    assert.equal(isDatabaseUnavailable({ code: 'ER_PARSE_ERROR' }), false);
    assert.equal(isDatabaseUnavailable(null), false);
    assert.equal(isDatabaseUnavailable('texto'), false);
  });

  test('detecta timeouts de consulta por código o mensaje', () => {
    assert.equal(isQueryTimeout({ code: 'PROTOCOL_SEQUENCE_TIMEOUT' }), true);
    assert.ok(QUERY_TIMEOUT_CODES.has('ER_QUERY_TIMEOUT'));
    assert.equal(isQueryTimeout({ message: 'inactivity timeout exceeded' }), true);
    assert.equal(isQueryTimeout({ code: 'ER_DUP_ENTRY' }), false);
    assert.equal(isQueryTimeout(undefined), false);
  });

  test('expone mensajes y Retry-After estables', () => {
    assert.equal(SERVICE_UNAVAILABLE_MESSAGE, 'Servicio temporalmente no disponible');
    assert.match(QUERY_TIMEOUT_MESSAGE, /consulta/i);
    assert.equal(RETRY_AFTER_SECONDS, 5);
  });
});
