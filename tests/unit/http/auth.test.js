import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  authenticateRequest,
  extractBearerToken,
  hasRole,
} from '../../../src/http/auth.js';

function request(headers = {}) {
  return { headers };
}

function service(verify) {
  return {
    verifyToken(token) {
      if (verify === 'ok') {
        return { username: 'admin', role: 'admin' };
      }
      throw new Error(`token inválido: ${token}`);
    },
  };
}

describe('extractBearerToken', () => {
  test('extrae el token de una cabecera Bearer', () => {
    assert.equal(extractBearerToken(request({ authorization: 'Bearer abc.def.ghi' })), 'abc.def.ghi');
    assert.equal(extractBearerToken(request({ authorization: 'bearer token-123' })), 'token-123');
    assert.equal(extractBearerToken(request({ authorization: 'Bearer    token-123' })), 'token-123');
  });

  test('devuelve null si falta la cabecera o el esquema es distinto', () => {
    assert.equal(extractBearerToken(request()), null);
    assert.equal(extractBearerToken(request({ authorization: 'Basic abc' })), null);
    assert.equal(extractBearerToken(request({ authorization: 'Bearer' })), null);
    assert.equal(extractBearerToken(request({ authorization: ['Bearer abc'] })), null);
    assert.equal(extractBearerToken(null), null);
  });
});

describe('authenticateRequest', () => {
  test('devuelve null si no hay token', () => {
    assert.equal(authenticateRequest(request(), service('ok')), null);
  });

  test('devuelve el usuario autenticado si el token es válido', () => {
    assert.deepEqual(
      authenticateRequest(request({ authorization: 'Bearer valido' }), service('ok')),
      { username: 'admin', role: 'admin' },
    );
  });

  test('devuelve null si el token es inválido', () => {
    assert.equal(
      authenticateRequest(request({ authorization: 'Bearer invalido' }), service('fail')),
      null,
    );
  });
});

describe('hasRole', () => {
  test('comprueba el rol del usuario autenticado', () => {
    assert.equal(hasRole({ username: 'admin', role: 'admin' }, 'admin'), true);
    assert.equal(hasRole({ username: 'admin', role: 'admin' }, 'user'), false);
    assert.equal(hasRole(null, 'admin'), false);
    assert.equal(hasRole({ username: 'admin' }, 'admin'), false);
  });
});
