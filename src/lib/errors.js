/**
 * Errores de dominio de la aplicación.
 *
 * Todos heredan de {@link AppError} para poder clasificarlos en la capa HTTP
 * sin exponer detalles internos al cliente.
 */

export class AppError extends Error {
  /**
   * @param {string} message
   * @param {{ code?: string, cause?: unknown }} [options]
   */
  constructor(message, { code = 'APP_ERROR', cause } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = new.target.name;
    this.code = code;
  }
}

export class ConfigError extends AppError {
  /**
   * @param {string} field variable de entorno que provocó el error
   * @param {string} [message]
   */
  constructor(field, message) {
    super(message ?? `Configuración inválida en ${field}`, { code: 'CONFIG_ERROR' });
    this.field = field;
  }
}

export class ValidationError extends AppError {
  /**
   * @param {string} field
   * @param {string} [message]
   */
  constructor(field, message) {
    super(message ?? `Valor inválido en ${field}`, { code: 'VALIDATION_ERROR' });
    this.field = field;
  }
}

export class ProviderError extends AppError {
  /**
   * @param {string} provider
   * @param {string} message
   * @param {{ cause?: unknown }} [options]
   */
  constructor(provider, message, { cause } = {}) {
    super(message, { code: 'PROVIDER_ERROR', cause });
    this.provider = provider;
  }
}

export class HttpError extends AppError {
  /**
   * @param {string} message
   * @param {{ status?: number|null, url?: string|null, retryable?: boolean, body?: string|null, cause?: unknown, code?: string }} [options]
   */
  constructor(
    message,
    { status = null, url = null, retryable = false, body = null, cause, code = 'HTTP_ERROR' } = {},
  ) {
    super(message, { code, cause });
    this.status = status;
    this.url = url;
    this.retryable = retryable;
    this.body = body;
  }
}

export class RequestError extends AppError {
  /**
   * Error de petición HTTP (JSON inválido, cuerpo demasiado grande, etc.).
   *
   * @param {number} status
   * @param {string} message
   */
  constructor(status, message) {
    super(message, { code: 'REQUEST_ERROR' });
    this.status = status;
  }
}

