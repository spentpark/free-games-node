import { NOOP_LOGGER } from '../logger.js';

/**
 * @param {number} hour
 * @param {number} minute
 */
function validateTime(hour, minute) {
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    throw new Error('La hora de ejecución debe ser un entero entre 0 y 23');
  }
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) {
    throw new Error('El minuto de ejecución debe ser un entero entre 0 y 59');
  }
}

/**
 * @param {string} timeZone
 */
function validateTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || timeZone.trim() === '') {
    throw new Error('La zona horaria es obligatoria');
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date());
  } catch {
    throw new Error(`Zona horaria IANA inválida: ${timeZone}`);
  }
}

/**
 * Calcula el próximo instante (estrictamente futuro) cuya hora local en
 * `timeZone` sea `hour:minute`. La búsqueda minuto a minuto sobre instantes
 * absolutos maneja correctamente los cambios de horario de verano.
 *
 * @param {{ from?: Date, hour?: number, minute?: number, timeZone?: string }} [options]
 * @returns {Date}
 */
export function computeNextRunAt({
  from = new Date(),
  hour = 13,
  minute = 0,
  timeZone = 'America/Santiago',
} = {}) {
  if (!(from instanceof Date) || Number.isNaN(from.getTime())) {
    throw new Error('La fecha de referencia es inválida');
  }
  validateTime(hour, minute);
  validateTimeZone(timeZone);

  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  });

  let candidate = new Date(from.getTime());
  candidate.setUTCSeconds(0, 0);
  if (candidate.getTime() <= from.getTime()) {
    candidate = new Date(candidate.getTime() + 60_000);
  }

  for (;;) {
    const parts = formatter.formatToParts(candidate);
    const wallHour = Number(parts.find((part) => part.type === 'hour')?.value);
    const wallMinute = Number(parts.find((part) => part.type === 'minute')?.value);
    if (wallHour === hour && wallMinute === minute) {
      return candidate;
    }
    candidate = new Date(candidate.getTime() + 60_000);
  }
}

/**
 * Scheduler diario sin dependencias externas.
 */
export class DailyScheduler {
  /**
   * @param {{
   *   task: () => Promise<unknown>|unknown,
   *   hour?: number,
   *   minute?: number,
   *   timeZone?: string,
   *   logger?: object,
   *   clock?: () => Date,
   *   timers?: { setTimeout: Function, clearTimeout: Function },
   * }} options
   */
  constructor({
    task,
    hour = 13,
    minute = 0,
    timeZone = 'America/Santiago',
    logger = NOOP_LOGGER,
    clock = () => new Date(),
    timers = { setTimeout, clearTimeout },
  }) {
    if (typeof task !== 'function') {
      throw new Error('DailyScheduler requiere una tarea (task)');
    }
    validateTime(hour, minute);
    validateTimeZone(timeZone);

    this.task = task;
    this.hour = hour;
    this.minute = minute;
    this.timeZone = timeZone;
    this.logger = logger;
    this.clock = clock;
    this.timers = timers;
    this.timer = null;
    this.currentRun = null;
    this.nextRunAt = null;
    this.stopped = false;
  }

  start() {
    if (this.timer !== null) {
      return;
    }
    this.stopped = false;
    this.scheduleNext();
  }

  stop() {
    this.stopped = true;
    if (this.timer !== null) {
      this.timers.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  scheduleNext() {
    if (this.stopped) {
      return;
    }

    const from = this.clock();
    const nextRunAt = computeNextRunAt({
      from,
      hour: this.hour,
      minute: this.minute,
      timeZone: this.timeZone,
    });
    const delay = Math.max(0, nextRunAt.getTime() - from.getTime());

    this.nextRunAt = nextRunAt;
    this.logger.info('Próxima ejecución programada', {
      nextRunAt: nextRunAt.toISOString(),
      delayMs: delay,
      timeZone: this.timeZone,
    });

    const handle = this.timers.setTimeout(() => {
      this.timer = null;
      this.currentRun = this.execute();
    }, delay);
    if (handle && typeof handle.unref === 'function') {
      handle.unref();
    }
    this.timer = handle;
  }

  async execute() {
    try {
      await this.task();
    } catch (error) {
      this.logger.error('La tarea programada falló', { error });
    } finally {
      this.scheduleNext();
    }
  }
}
