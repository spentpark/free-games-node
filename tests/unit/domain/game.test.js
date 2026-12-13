import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  STORES,
  STORE_IDS,
  gameKey,
  normalizeGame,
  parseDate,
  parsePrice,
} from '../../../src/domain/game.js';
import { ValidationError } from '../../../src/lib/errors.js';

const NOW = new Date('2026-12-13T16:00:00.000Z');

function validGame(overrides = {}) {
  return {
    store: 'epic',
    externalId: 'abc-123',
    title: '  Un Juego  ',
    description: '  Descripción  ',
    storeUrl: ' https://store.example.test/juego ',
    imageUrl: ' https://img.example.test/juego.jpg ',
    originalPrice: 39.99,
    salePrice: 0,
    currency: 'usd',
    startsAt: '2026-12-10T16:00:00.000Z',
    endsAt: '2026-12-17 16:00',
    ...overrides,
  };
}

describe('catálogo de tiendas', () => {
  test('expone las ocho tiendas requeridas', () => {
    assert.deepEqual(STORE_IDS, [
      'epic',
      'steam',
      'gog',
      'ubisoft',
      'microsoft',
      'playstation',
      'nintendo',
      'amazon',
    ]);
    assert.equal(STORES.epic, 'Epic Games Store');
    assert.equal(STORES.amazon, 'Amazon Games');
  });
});

describe('parsePrice', () => {
  test('acepta números y cadenas con moneda', () => {
    assert.equal(parsePrice(0), 0);
    assert.equal(parsePrice(12.5), 12.5);
    assert.equal(parsePrice('12.50'), 12.5);
    assert.equal(parsePrice('$39.99'), 39.99);
    assert.equal(parsePrice('1,234.56 USD'), 1234.56);
    assert.equal(parsePrice('Gratis'), 0);
    assert.equal(parsePrice('Free'), 0);
  });

  test('devuelve null para valores no monetarios', () => {
    for (const value of [null, undefined, '', '   ', 'N/A', 'TBD', 'abc', -1, Number.NaN, Infinity]) {
      assert.equal(parsePrice(value), null, `valor: ${String(value)}`);
    }
  });
});

describe('parseDate', () => {
  test('acepta Date, epoch, ISO y fechas de MariaDB', () => {
    assert.equal(parseDate(new Date('2026-01-01T00:00:00Z')).toISOString(), '2026-01-01T00:00:00.000Z');
    assert.equal(parseDate(1767225600000).toISOString(), '2026-01-01T00:00:00.000Z');
    assert.equal(parseDate('2026-01-02T03:04:05.000Z').toISOString(), '2026-01-02T03:04:05.000Z');
    assert.equal(parseDate('2026-01-02').toISOString(), '2026-01-02T00:00:00.000Z');
    assert.equal(parseDate('2026-01-02 03:04:05').toISOString(), '2026-01-02T03:04:05.000Z');
    assert.equal(parseDate('2026-01-02 03:04').toISOString(), '2026-01-02T03:04:00.000Z');
  });

  test('devuelve null para fechas inválidas', () => {
    for (const value of [null, undefined, '', 'no-es-fecha', '2026-13-40', new Date('invalid')]) {
      assert.equal(parseDate(value), null, `valor: ${String(value)}`);
    }
  });
});

describe('normalizeGame', () => {
  test('normaliza, recorta y valida los campos', () => {
    const game = normalizeGame(validGame(), { now: NOW });

    assert.deepEqual(game, {
      store: 'epic',
      externalId: 'abc-123',
      title: 'Un Juego',
      description: 'Descripción',
      storeUrl: 'https://store.example.test/juego',
      imageUrl: 'https://img.example.test/juego.jpg',
      originalPrice: 39.99,
      salePrice: 0,
      currency: 'USD',
      startsAt: new Date('2026-12-10T16:00:00.000Z'),
      endsAt: new Date('2026-12-17T16:00:00.000Z'),
      fetchedAt: NOW,
    });
  });

  test('usa now como fetchedAt y acepta un fetchedAt explícito', () => {
    assert.equal(normalizeGame(validGame(), { now: NOW }).fetchedAt, NOW);
    const explicit = new Date('2026-01-01T00:00:00Z');
    assert.equal(
      normalizeGame(validGame({ fetchedAt: explicit }), { now: NOW }).fetchedAt.toISOString(),
      '2026-01-01T00:00:00.000Z',
    );
  });

  test('convierte campos opcionales vacíos en null', () => {
    const game = normalizeGame(
      validGame({
        description: '   ',
        storeUrl: '',
        imageUrl: undefined,
        originalPrice: 'N/A',
        salePrice: null,
        currency: 'dólares',
        startsAt: null,
        endsAt: 'nope',
      }),
      { now: NOW },
    );

    assert.equal(game.description, null);
    assert.equal(game.storeUrl, null);
    assert.equal(game.imageUrl, null);
    assert.equal(game.originalPrice, null);
    assert.equal(game.salePrice, null);
    assert.equal(game.currency, null);
    assert.equal(game.startsAt, null);
    assert.equal(game.endsAt, null);
  });

  test('recorta títulos y descripciones demasiado largos', () => {
    const game = normalizeGame(
      validGame({ title: 'x'.repeat(700), description: 'y'.repeat(7000) }),
      { now: NOW },
    );

    assert.equal(game.title.length, 512);
    assert.equal(game.description.length, 5000);
  });

  test('exige store, externalId y title', () => {
    assert.throws(() => normalizeGame(validGame({ store: '' })), ValidationError);
    assert.throws(() => normalizeGame(validGame({ store: 'origin' })), ValidationError);
    assert.throws(() => normalizeGame(validGame({ externalId: '  ' })), ValidationError);
    assert.throws(() => normalizeGame(validGame({ title: '' })), ValidationError);
  });

  test('rechaza entradas que no son objetos', () => {
    for (const value of [null, undefined, 'texto', 42]) {
      assert.throws(() => normalizeGame(value), ValidationError);
    }
  });

  test('gameKey identifica un juego por tienda e id externo', () => {
    const game = normalizeGame(validGame(), { now: NOW });
    assert.equal(gameKey(game), 'epic:abc-123');
  });
});
