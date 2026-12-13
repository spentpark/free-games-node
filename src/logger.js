/**
 * Logger estructurado (JSON por línea) sin dependencias externas.
 *
 * @typedef {'debug'|'info'|'warn'|'error'|'silent'} LogLevel
 */

export const LOG_LEVELS = Object.freeze(['debug', 'info', 'warn', 'error', 'silent']);

/** Logger que descarta todo (útil en tests y dependencias opcionales). */
export const NOOP_LOGGER = Object.freeze({
  debug() {},
  info() {},
  warn() {},
  error() {},
  child() {
    return this;
  },
});

const LEVEL_WEIGHTS = Object.freeze({
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
});

/**
 * @param {unknown} value
 * @returns {unknown}
 */
function serializeValue(value) {
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      stack: value.stack,
    };
  }
  return value;
}

/**
 * Crea un logger que escribe una línea JSON por evento.
 *
 * @param {object} [options]
 * @param {LogLevel} [options.level]
 * @param {{ write: (chunk: string) => void }} [options.destination]
 * @param {() => Date} [options.clock]
 * @param {Record<string, unknown>} [options.context]
 */
export function createLogger({
  level = 'info',
  destination = process.stdout,
  clock = () => new Date(),
  context = {},
} = {}) {
  if (!LOG_LEVELS.includes(level)) {
    throw new Error(`Nivel de log inválido: ${level}. Válidos: ${LOG_LEVELS.join(', ')}`);
  }

  const threshold = LEVEL_WEIGHTS[level];

  /**
   * @param {Exclude<LogLevel, 'silent'>} eventLevel
   * @param {string} message
   * @param {Record<string, unknown>} [fields]
   */
  function emit(eventLevel, message, fields = {}) {
    if (LEVEL_WEIGHTS[eventLevel] < threshold) {
      return;
    }

    const entry = {
      time: clock().toISOString(),
      level: eventLevel,
      msg: message,
      ...context,
    };

    for (const [key, value] of Object.entries(fields)) {
      entry[key] = serializeValue(value);
    }

    destination.write(`${JSON.stringify(entry)}\n`);
  }

  return {
    level,
    debug: (message, fields) => emit('debug', message, fields),
    info: (message, fields) => emit('info', message, fields),
    warn: (message, fields) => emit('warn', message, fields),
    error: (message, fields) => emit('error', message, fields),
    /**
     * @param {Record<string, unknown>} extraContext
     */
    child: (extraContext = {}) =>
      createLogger({
        level,
        destination,
        clock,
        context: { ...context, ...extraContext },
      }),
  };
}
