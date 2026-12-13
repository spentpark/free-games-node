import { HttpError } from './errors.js';

export const USER_AGENT = 'free-games-node/1.0';

/**
 * Cliente HTTP mínimo sobre `fetch` con timeout, reintentos y errores tipados.
 *
 * @param {object} [options]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {number} [options.timeoutMs]
 * @param {number} [options.retries]
 * @param {number} [options.retryDelayMs]
 * @param {(ms: number) => Promise<void>} [options.sleep]
 * @param {{ warn: (message: string, fields?: object) => void } | null} [options.logger]
 * @param {string} [options.userAgent]
 */
export function createHttpClient({
  fetchImpl = globalThis.fetch,
  timeoutMs = 15000,
  retries = 2,
  retryDelayMs = 250,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  logger = null,
  userAgent = USER_AGENT,
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('No hay implementación de fetch disponible');
  }

  /**
   * @param {string} url
   * @param {RequestInit & { timeout?: number }} [options]
   */
  async function request(url, { method = 'GET', headers = {}, timeout, ...rest } = {}) {
    const perRequestTimeout = timeout ?? timeoutMs;
    let lastError;

    for (let attempt = 0; attempt <= retries; attempt += 1) {
      if (attempt > 0 && lastError) {
        logger?.warn('Reintentando petición HTTP', {
          url,
          attempt,
          error: lastError.message,
        });
        await sleep(retryDelayMs * attempt);
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), perRequestTimeout);

      try {
        const response = await fetchImpl(url, {
          ...rest,
          method,
          headers: {
            'user-agent': userAgent,
            accept: '*/*',
            ...headers,
          },
          signal: controller.signal,
        });
        const text = await response.text();

        if (!response.ok) {
          const error = new HttpError(`HTTP ${response.status} al solicitar ${url}`, {
            status: response.status,
            url,
            retryable: response.status >= 500 || response.status === 429,
            body: text.slice(0, 500),
          });

          if (error.retryable && attempt < retries) {
            lastError = error;
            continue;
          }
          throw error;
        }

        return { status: response.status, headers: response.headers, text, url };
      } catch (error) {
        if (error instanceof HttpError) {
          throw error;
        }

        const isAbort = error?.name === 'AbortError';
        const wrapped = new HttpError(
          isAbort
            ? `Timeout de ${perRequestTimeout}ms al solicitar ${url}`
            : `No se pudo conectar con ${url}: ${error.message}`,
          {
            url,
            retryable: true,
            code: isAbort ? 'HTTP_TIMEOUT' : 'HTTP_NETWORK',
            cause: error,
          },
        );

        if (attempt < retries) {
          lastError = wrapped;
          continue;
        }
        throw wrapped;
      } finally {
        clearTimeout(timer);
      }
    }

    /* c8 ignore next */
    throw lastError ?? new HttpError(`No se pudo solicitar ${url}`, { url });
  }

  /**
   * @param {string} url
   * @param {object} [options]
   */
  async function getText(url, { headers = {}, ...rest } = {}) {
    const result = await request(url, {
      ...rest,
      headers: { accept: '*/*', ...headers },
    });
    return result.text;
  }

  /**
   * @param {string} url
   * @param {object} [options]
   */
  async function getJson(url, { headers = {}, ...rest } = {}) {
    const result = await request(url, {
      ...rest,
      headers: { accept: 'application/json', ...headers },
    });

    try {
      return JSON.parse(result.text);
    } catch (error) {
      throw new HttpError(`Respuesta JSON inválida de ${url}`, {
        status: result.status,
        url,
        code: 'INVALID_JSON',
        body: result.text.slice(0, 500),
        cause: error,
      });
    }
  }

  return { request, getJson, getText };
}
