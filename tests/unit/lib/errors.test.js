import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  AppError,
  ConfigError,
  HttpError,
  ProviderError,
  ValidationError,
} from '../../../src/lib/errors.js';

describe('errores de la aplicación', () => {
  test('AppError conserva mensaje, código y causa', () => {
    const cause = new Error('raíz');
    const error = new AppError('algo falló', { code: 'E_ALGO', cause });

    assert.equal(error.name, 'AppError');
    assert.equal(error.message, 'algo falló');
    assert.equal(error.code, 'E_ALGO');
    assert.equal(error.cause, cause);
    assert.ok(error instanceof Error);
  });

  test('ConfigError expone el campo inválido', () => {
    const error = new ConfigError('PORT', 'PORT debe ser numérico');

    assert.ok(error instanceof AppError);
    assert.equal(error.field, 'PORT');
    assert.equal(error.code, 'CONFIG_ERROR');
    assert.equal(error.message, 'PORT debe ser numérico');
  });

  test('ValidationError expone el campo inválido', () => {
    const error = new ValidationError('title', 'title es obligatorio');

    assert.equal(error.field, 'title');
    assert.equal(error.code, 'VALIDATION_ERROR');
  });

  test('ProviderError identifica el provider', () => {
    const cause = new Error('http 500');
    const error = new ProviderError('epic', 'no se pudo obtener el catálogo', { cause });

    assert.equal(error.provider, 'epic');
    assert.equal(error.code, 'PROVIDER_ERROR');
    assert.equal(error.cause, cause);
  });

  test('HttpError modela status, url y reintentabilidad', () => {
    const error = new HttpError('respuesta 503', {
      status: 503,
      url: 'https://example.test/api',
      retryable: true,
      body: 'unavailable',
    });

    assert.equal(error.code, 'HTTP_ERROR');
    assert.equal(error.status, 503);
    assert.equal(error.url, 'https://example.test/api');
    assert.equal(error.retryable, true);
    assert.equal(error.body, 'unavailable');
  });
});
