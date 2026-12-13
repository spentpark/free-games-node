import * as Sentry from '@sentry/node';

import { NOOP_LOGGER } from '../logger.js';

/** Cabeceras que nunca deben llegar a Sentry (tokens, cookies, API keys). */
export const SENSITIVE_HEADER_PATTERN = /authorization|cookie|set-cookie|x-api-key|proxy-authorization/i;

/** Claves de contexto permitidas (evita enviar objetos arbitrarios/PII). */
const ALLOWED_CONTEXT_KEYS = [
  'requestId',
  'method',
  'path',
  'status',
  'source',
  'provider',
  'store',
  'durationMs',
];

/**
 * Elimina cabeceras sensibles de un evento de Sentry (defensa en profundidad:
 * la app no adjunta la request, pero el SDK podría hacerlo automáticamente).
 *
 * @param {Record<string, any>} event
 * @returns {Record<string, any>}
 */
export function sanitizeSentryEvent(event) {
  if (!event || typeof event !== 'object') {
    return event;
  }

  const headers = event.request?.headers;
  if (!headers || typeof headers !== 'object') {
    return event;
  }

  const sanitized = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!SENSITIVE_HEADER_PATTERN.test(name)) {
      sanitized[name] = value;
    }
  }
  event.request.headers = sanitized;
  return event;
}

/**
 * @param {Record<string, unknown>} context
 * @returns {Record<string, string|number|boolean>}
 */
function sanitizeContext(context) {
  const safe = {};
  for (const key of ALLOWED_CONTEXT_KEYS) {
    const value = context?.[key];
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      safe[key] = value;
    }
  }
  return safe;
}

/** Tracker no-op: se usa cuando Sentry está deshabilitado o en tests. */
export const NOOP_ERROR_TRACKER = Object.freeze({
  init() {
    return false;
  },
  captureException() {
    return false;
  },
  log() {
    return false;
  },
  startCheckIn() {
    return null;
  },
  finishCheckIn() {
    return false;
  },
  async close() {
    return true;
  },
  get enabled() {
    return false;
  },
});

/**
 * Crea el tracker de errores con Sentry opcional.
 *
 * Sin `SENTRY_DSN` no se inicializa nada y todos los métodos son no-op, por lo
 * que el servicio funciona igual en desarrollo/test.
 *
 * @param {{
 *   config: { sentry: {
 *     dsn: string,
 *     enabled: boolean,
 *     environment: string,
 *     release: string|null,
 *     tracesSampleRate: number,
 *     debug: boolean,
 *   } },
 *   sentry?: { init: Function, withScope: Function, captureException: Function, close: Function },
 *   logger?: object,
 * }} options
 */
export function createErrorTracker({ config, sentry = Sentry, logger = NOOP_LOGGER } = {}) {
  if (!config || typeof config !== 'object') {
    throw new Error('createErrorTracker requiere la configuración de la aplicación');
  }

  const sentryConfig = config.sentry ?? {};
  let initialized = false;

  function init() {
    if (!sentryConfig.enabled || !sentryConfig.dsn) {
      logger.info('Sentry deshabilitado (SENTRY_DSN vacío o SENTRY_ENABLED=false)');
      return false;
    }

    try {
      sentry.init({
        dsn: sentryConfig.dsn,
        environment: sentryConfig.environment,
        ...(sentryConfig.release ? { release: sentryConfig.release } : {}),
        tracesSampleRate: sentryConfig.tracesSampleRate ?? 0,
        debug: Boolean(sentryConfig.debug),
        // Nunca enviar IPs, cookies ni cabeceras de autenticación por defecto.
        sendDefaultPii: false,
        initialScope: { tags: { service: 'free-games-node' } },
        beforeSend: sanitizeSentryEvent,
      });
      initialized = true;
      logger.info('Sentry inicializado', {
        environment: sentryConfig.environment,
        release: sentryConfig.release,
        tracesSampleRate: sentryConfig.tracesSampleRate,
      });
      return true;
    } catch (error) {
      logger.warn('No se pudo inicializar Sentry', { error });
      initialized = false;
      return false;
    }
  }

  /**
   * @param {unknown} error
   * @param {Record<string, unknown>} [context]
   * @returns {boolean}
   */
  function captureException(error, context = {}) {
    if (!initialized) {
      return false;
    }

    try {
      sentry.withScope((scope) => {
        if (context.requestId) {
          scope.setTag('request_id', String(context.requestId));
        }
        if (context.method) {
          scope.setTag('http.method', String(context.method));
        }
        if (context.path) {
          scope.setTag('http.path', String(context.path));
        }
        if (context.status) {
          scope.setTag('http.status_code', String(context.status));
        }
        if (context.source) {
          scope.setTag('source', String(context.source));
        }
        if (context.provider) {
          scope.setTag('provider', String(context.provider));
        }
        scope.setExtra('context', sanitizeContext(context));
        sentry.captureException(error);
      });
      return true;
    } catch (captureError) {
      logger.warn('Sentry no pudo capturar el error', { error: captureError });
      return false;
    }
  }

  /**
   * Envía un log estructurado a Sentry (solo atributos escalares).
   *
   * @param {'trace'|'debug'|'info'|'warn'|'error'|'fatal'} level
   * @param {string} message
   * @param {Record<string, unknown>} [attributes]
   * @returns {boolean}
   */
  function log(level, message, attributes = {}) {
    const loggerApi = sentry.logger;
    if (!initialized || !loggerApi || typeof loggerApi[level] !== 'function') {
      return false;
    }

    try {
      loggerApi[level](message, sanitizeContext(attributes));
      return true;
    } catch (logError) {
      logger.warn('Sentry no pudo enviar el log', { error: logError });
      return false;
    }
  }

  /**
   * Inicia un check-in de cron monitoring para la tarea programada.
   *
   * @param {string} monitorSlug
   * @param {object} monitorConfig
   * @returns {string|null}
   */
  function startCheckIn(monitorSlug, monitorConfig) {
    if (!initialized || typeof sentry.captureCheckIn !== 'function') {
      return null;
    }

    try {
      return sentry.captureCheckIn(
        { monitorSlug, status: 'in_progress' },
        monitorConfig,
      );
    } catch (checkInError) {
      logger.warn('Sentry no pudo iniciar el check-in del cron', { error: checkInError });
      return null;
    }
  }

  /**
   * @param {string|null} checkInId
   * @param {'ok'|'error'} status
   * @returns {boolean}
   */
  function finishCheckIn(checkInId, status = 'ok') {
    if (!initialized || !checkInId || typeof sentry.captureCheckIn !== 'function') {
      return false;
    }

    try {
      sentry.captureCheckIn({ checkInId, status });
      return true;
    } catch (checkInError) {
      logger.warn('Sentry no pudo cerrar el check-in del cron', { error: checkInError });
      return false;
    }
  }

  /**
   * @param {number} [timeoutMs]
   * @returns {Promise<boolean>}
   */
  async function close(timeoutMs = 2000) {
    if (!initialized) {
      return true;
    }

    initialized = false;
    try {
      return await sentry.close(timeoutMs);
    } catch (error) {
      logger.warn('Sentry no se pudo cerrar correctamente', { error });
      return false;
    }
  }

  return {
    init,
    captureException,
    log,
    startCheckIn,
    finishCheckIn,
    close,
    get enabled() {
      return initialized;
    },
  };
}
