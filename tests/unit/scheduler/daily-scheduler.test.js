import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { DailyScheduler, computeNextRunAt } from '../../../src/scheduler/daily-scheduler.js';

function createTimers() {
  const scheduled = [];
  return {
    scheduled,
    setTimeout(callback, delay) {
      const handle = { callback, delay, cleared: false };
      scheduled.push(handle);
      return handle;
    },
    clearTimeout(handle) {
      handle.cleared = true;
    },
  };
}

function createLoggerSpy() {
  return {
    infos: [],
    errors: [],
    info(message, fields) {
      this.infos.push({ message, fields });
    },
    error(message, fields) {
      this.errors.push({ message, fields });
    },
  };
}

function formatInZone(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get('hour')}:${get('minute')}`;
}

describe('computeNextRunAt', () => {
  test('calcula la próxima ejecución del mismo día', () => {
    const next = computeNextRunAt({
      from: new Date('2026-01-01T12:30:00.000Z'),
      hour: 13,
      minute: 0,
      timeZone: 'UTC',
    });

    assert.equal(next.toISOString(), '2026-01-01T13:00:00.000Z');
  });

  test('si ya pasó la hora, calcula la del día siguiente', () => {
    const next = computeNextRunAt({
      from: new Date('2026-01-01T13:00:01.000Z'),
      hour: 13,
      minute: 0,
      timeZone: 'UTC',
    });

    assert.equal(next.toISOString(), '2026-01-02T13:00:00.000Z');
  });

  test('a la hora exacta programa la del día siguiente (no ejecuta dos veces el mismo día)', () => {
    const next = computeNextRunAt({
      from: new Date('2026-01-01T13:00:00.000Z'),
      hour: 13,
      minute: 0,
      timeZone: 'UTC',
    });

    assert.equal(next.toISOString(), '2026-01-02T13:00:00.000Z');
  });

  test('admite segundos y minutos distintos de cero', () => {
    const next = computeNextRunAt({
      from: new Date('2026-01-01T12:59:59.000Z'),
      hour: 13,
      minute: 0,
      timeZone: 'UTC',
    });

    assert.equal(next.toISOString(), '2026-01-01T13:00:00.000Z');
  });

  test('respeta la zona horaria configurada (America/Santiago)', () => {
    // 12:00 en Santiago (UTC-3 en enero) => 15:00Z
    const next = computeNextRunAt({
      from: new Date('2026-01-15T15:00:00.000Z'),
      hour: 13,
      minute: 0,
      timeZone: 'America/Santiago',
    });

    assert.equal(next.toISOString(), '2026-01-15T16:00:00.000Z');
    assert.equal(formatInZone(next, 'America/Santiago'), '13:00');
  });

  test('funciona en un día de cambio de horario de verano', () => {
    const from = new Date('2026-09-05T12:00:00.000Z');
    const next = computeNextRunAt({
      from,
      hour: 13,
      minute: 0,
      timeZone: 'America/Santiago',
    });

    assert.ok(next.getTime() > from.getTime());
    assert.ok(next.getTime() - from.getTime() <= 24 * 60 * 60 * 1000);
    assert.equal(formatInZone(next, 'America/Santiago'), '13:00');
  });

  test('rechaza una hora inválida', () => {
    assert.throws(
      () => computeNextRunAt({ from: new Date(), hour: 24, minute: 0, timeZone: 'UTC' }),
      /hora/i,
    );
    assert.throws(
      () => computeNextRunAt({ from: new Date(), hour: 13, minute: 60, timeZone: 'UTC' }),
      /minuto/i,
    );
  });

  test('rechaza una zona horaria inválida', () => {
    assert.throws(
      () => computeNextRunAt({ from: new Date(), hour: 13, minute: 0, timeZone: 'Marte/Olympus' }),
      /zona horaria/i,
    );
  });

  test('rechaza una fecha de referencia inválida', () => {
    assert.throws(
      () => computeNextRunAt({ from: new Date('invalid'), hour: 13, minute: 0, timeZone: 'UTC' }),
      /fecha/i,
    );
  });
});

describe('DailyScheduler', () => {
  test('programa la próxima ejecución al arrancar', () => {
    const timers = createTimers();
    const logger = createLoggerSpy();
    const scheduler = new DailyScheduler({
      task: async () => {},
      hour: 13,
      minute: 0,
      timeZone: 'UTC',
      clock: () => new Date('2026-01-01T12:30:00.000Z'),
      timers,
      logger,
    });

    scheduler.start();

    assert.equal(timers.scheduled.length, 1);
    assert.equal(timers.scheduled[0].delay, 30 * 60 * 1000);
    assert.equal(scheduler.nextRunAt.toISOString(), '2026-01-01T13:00:00.000Z');
    assert.equal(logger.infos.length, 1);
  });

  test('start es idempotente mientras ya está activo', () => {
    const timers = createTimers();
    const scheduler = new DailyScheduler({
      task: async () => {},
      timeZone: 'UTC',
      clock: () => new Date('2026-01-01T12:30:00.000Z'),
      timers,
    });

    scheduler.start();
    scheduler.start();

    assert.equal(timers.scheduled.length, 1);
  });

  test('stop cancela el timer pendiente', () => {
    const timers = createTimers();
    const scheduler = new DailyScheduler({
      task: async () => {},
      timeZone: 'UTC',
      clock: () => new Date('2026-01-01T12:30:00.000Z'),
      timers,
    });

    scheduler.start();
    scheduler.stop();

    assert.equal(timers.scheduled[0].cleared, true);
    assert.equal(scheduler.timer, null);
  });

  test('al dispararse ejecuta la tarea y programa el día siguiente', async () => {
    const timers = createTimers();
    let runs = 0;
    const scheduler = new DailyScheduler({
      task: async () => {
        runs += 1;
      },
      timeZone: 'UTC',
      clock: () => new Date('2026-01-01T12:30:00.000Z'),
      timers,
    });

    scheduler.start();
    timers.scheduled[0].callback();
    await scheduler.currentRun;

    assert.equal(runs, 1);
    assert.equal(timers.scheduled.length, 2);
    assert.equal(timers.scheduled[1].delay, 30 * 60 * 1000);
  });

  test('registra el error de una tarea fallida y reprograma', async () => {
    const timers = createTimers();
    const logger = createLoggerSpy();
    const scheduler = new DailyScheduler({
      task: async () => {
        throw new Error('falló el refresco');
      },
      timeZone: 'UTC',
      clock: () => new Date('2026-01-01T12:30:00.000Z'),
      timers,
      logger,
    });

    scheduler.start();
    timers.scheduled[0].callback();
    await scheduler.currentRun;

    assert.equal(logger.errors.length, 1);
    assert.match(logger.errors[0].fields.error.message, /refresco/);
    assert.equal(timers.scheduled.length, 2);
  });

  test('no programa la siguiente ejecución si se detuvo durante la tarea', async () => {
    const timers = createTimers();
    let resolveTask;
    const scheduler = new DailyScheduler({
      task: () => new Promise((resolve) => { resolveTask = resolve; }),
      timeZone: 'UTC',
      clock: () => new Date('2026-01-01T12:30:00.000Z'),
      timers,
    });

    scheduler.start();
    timers.scheduled[0].callback();
    scheduler.stop();
    resolveTask();
    await scheduler.currentRun;

    assert.equal(timers.scheduled.length, 1);
  });

  test('no agenda nada después de stop si la tarea ya terminó', async () => {
    const timers = createTimers();
    const scheduler = new DailyScheduler({
      task: async () => {},
      timeZone: 'UTC',
      clock: () => new Date('2026-01-01T12:30:00.000Z'),
      timers,
    });

    scheduler.start();
    scheduler.stop();
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(timers.scheduled.length, 1);
  });

  test('valida la tarea y los parámetros de agenda', () => {
    assert.throws(() => new DailyScheduler({}), /tarea/i);
    assert.throws(
      () => new DailyScheduler({ task: async () => {}, hour: 25, timeZone: 'UTC' }),
      /hora/i,
    );
    assert.throws(
      () => new DailyScheduler({ task: async () => {}, timeZone: 'Marte/Olympus' }),
      /zona horaria/i,
    );
  });
});
