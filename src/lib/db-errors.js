/**
 * Clasificación de errores de MariaDB para la capa HTTP.
 *
 * Se replica el contrato de `backend-node20`: base de datos caída → 503 con
 * `Retry-After`; query cancelada por timeout → 504.
 */

/** Códigos que indican que la base de datos no está disponible. */
export const DB_UNAVAILABLE_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EPIPE',
  'ETIMEDOUT',
  'POOL_CLOSED',
  'POOL_ENQUEUELIMIT',
  'PROTOCOL_CONNECTION_LOST',
  'ER_ACCESS_DENIED_ERROR',
  'ER_CON_COUNT_ERROR',
  'ER_HOST_IS_BLOCKED',
  'ER_SERVER_SHUTDOWN',
  'ER_SOCKET_UNEXPECTED_CLOSE',
]);

/** Códigos que indican que la query superó su timeout. */
export const QUERY_TIMEOUT_CODES = new Set([
  'ER_QUERY_TIMEOUT',
  'PROTOCOL_SEQUENCE_TIMEOUT',
]);

export const SERVICE_UNAVAILABLE_MESSAGE = 'Servicio temporalmente no disponible';
export const QUERY_TIMEOUT_MESSAGE = 'La consulta tardó demasiado; prueba a acotar los filtros';
export const RETRY_AFTER_SECONDS = 5;

/**
 * @param {unknown} error
 * @returns {boolean}
 */
export function isQueryTimeout(error) {
  if (!error || typeof error !== 'object') {
    return false;
  }

  if (typeof error.code === 'string' && QUERY_TIMEOUT_CODES.has(error.code)) {
    return true;
  }

  return (
    typeof error.message === 'string' &&
    /(inactivity|query)\s+timeout/i.test(error.message)
  );
}

/**
 * @param {unknown} error
 * @returns {boolean}
 */
export function isDatabaseUnavailable(error) {
  if (!error || typeof error !== 'object') {
    return false;
  }

  if (typeof error.code === 'string' && DB_UNAVAILABLE_CODES.has(error.code)) {
    return true;
  }

  return (
    error.fatal === true &&
    typeof error.code === 'string' &&
    (error.code.startsWith('PROTOCOL_') || error.code.startsWith('ER_'))
  );
}
