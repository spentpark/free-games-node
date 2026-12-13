import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  RequestError,
  AppError,
} from '../../../src/lib/errors.js';

describe('RequestError', () => {
  test('modela errores HTTP de petición con status', () => {
    const error = new RequestError(413, 'El cuerpo es demasiado grande');

    assert.ok(error instanceof AppError);
    assert.equal(error.status, 413);
    assert.equal(error.message, 'El cuerpo es demasiado grande');
    assert.equal(error.code, 'REQUEST_ERROR');
  });
});
