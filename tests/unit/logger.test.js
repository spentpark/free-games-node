import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createLogger, LOG_LEVELS } from '../../src/logger.js';

function createDestination() {
  return {
    lines: [],
    write(chunk) {
      this.lines.push(JSON.parse(chunk));
    },
  };
}

describe('createLogger', () => {
  test('escribe JSON estructurado con timestamp y contexto', () => {
    const destination = createDestination();
    const clock = () => new Date('2026-01-02T03:04:05.000Z');
    const logger = createLogger({ level: 'debug', destination, clock, context: { service: 'test' } });

    logger.info('hola', { intento: 1 });

    assert.equal(destination.lines.length, 1);
    assert.deepEqual(destination.lines[0], {
      time: '2026-01-02T03:04:05.000Z',
      level: 'info',
      msg: 'hola',
      service: 'test',
      intento: 1,
    });
  });

  test('filtra por nivel configurado', () => {
    const destination = createDestination();
    const logger = createLogger({ level: 'warn', destination, clock: () => new Date(0) });

    logger.debug('debug');
    logger.info('info');
    logger.warn('warn');
    logger.error('error');

    assert.deepEqual(destination.lines.map((line) => line.level), ['warn', 'error']);
  });

  test('el nivel silent no emite nada', () => {
    const destination = createDestination();
    const logger = createLogger({ level: 'silent', destination, clock: () => new Date(0) });

    logger.error('nada');

    assert.equal(destination.lines.length, 0);
  });

  test('serializa instancias de Error en los campos', () => {
    const destination = createDestination();
    const logger = createLogger({ level: 'info', destination, clock: () => new Date(0) });
    const error = new Error('boom');

    logger.error('fallo', { err: error, code: 'E_TEST' });

    const [line] = destination.lines;
    assert.equal(line.err.name, 'Error');
    assert.equal(line.err.message, 'boom');
    assert.equal(line.code, 'E_TEST');
    assert.match(line.err.stack, /boom/);
  });

  test('child hereda el contexto y comparte destino', () => {
    const destination = createDestination();
    const logger = createLogger({
      level: 'info',
      destination,
      clock: () => new Date(0),
      context: { app: 'free-games' },
    });

    const child = logger.child({ provider: 'epic' });
    child.info('listo');

    assert.deepEqual(destination.lines[0], {
      time: '1970-01-01T00:00:00.000Z',
      level: 'info',
      msg: 'listo',
      app: 'free-games',
      provider: 'epic',
    });
  });

  test('helper child no altera el contexto del padre', () => {
    const destination = createDestination();
    const logger = createLogger({ destination, clock: () => new Date(0), context: { scope: 'root' } });

    logger.child({ extra: true });
    logger.info('padre');

    assert.deepEqual(destination.lines[0], {
      time: '1970-01-01T00:00:00.000Z',
      level: 'info',
      msg: 'padre',
      scope: 'root',
    });
  });

  test('expone los niveles disponibles', () => {
    assert.deepEqual(LOG_LEVELS, ['debug', 'info', 'warn', 'error', 'silent']);
  });

  test('rechaza un nivel inválido', () => {
    assert.throws(() => createLogger({ level: 'verbose' }), /nivel de log/i);
  });
});
