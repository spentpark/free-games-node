import { createServer } from 'node:http';
import { serializeGame } from '../domain/game.js';
import { ValidationError } from '../lib/errors.js';
import { NOOP_LOGGER } from '../logger.js';

/**
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {unknown} payload
 */
function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('content-length', Buffer.byteLength(body));
  res.end(body);
}

/**
 * @param {import('node:http').ServerResponse} res
 * @param {string} allowed
 */
function methodNotAllowed(res, allowed) {
  res.setHeader('allow', allowed);
  sendJson(res, 405, {
    error: { code: 'METHOD_NOT_ALLOWED', message: `Método no permitido; use ${allowed}` },
  });
}

/**
 * @param {string} pathname
 */
function normalizePath(pathname) {
  if (pathname.length <= 1) {
    return '/';
  }
  return pathname.replace(/\/+$/, '') || '/';
}

/**
 * @param {import('node:http').IncomingMessage} req
 * @param {string|null} refreshToken
 */
function isAuthorized(req, refreshToken) {
  if (!refreshToken) {
    return true;
  }
  return req.headers?.authorization === `Bearer ${refreshToken}`;
}

/**
 * Crea el handler de peticiones HTTP (exportado para pruebas unitarias).
 *
 * @param {{
 *   gamesQueryService: { list: Function },
 *   freeGamesService: { refresh: Function },
 *   logger?: object,
 *   refreshToken?: string|null,
 *   version?: string,
 *   startedAt?: number,
 * }} options
 */
export function createRequestHandler({
  gamesQueryService,
  freeGamesService,
  logger = NOOP_LOGGER,
  refreshToken = null,
  version = '1.0.0',
  startedAt = Date.now(),
}) {
  if (!gamesQueryService || typeof gamesQueryService.list !== 'function') {
    throw new Error('createHttpServer requiere gamesQueryService');
  }
  if (!freeGamesService || typeof freeGamesService.refresh !== 'function') {
    throw new Error('createHttpServer requiere freeGamesService');
  }

  return async function handleRequest(req, res) {
    let url;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      sendJson(res, 400, { error: { code: 'BAD_REQUEST', message: 'URL de petición inválida' } });
      return;
    }

    const method = (req.method ?? 'GET').toUpperCase();
    const path = normalizePath(url.pathname);

    try {
      if (path === '/health') {
        if (method !== 'GET') {
          methodNotAllowed(res, 'GET');
          return;
        }
        sendJson(res, 200, {
          status: 'ok',
          version,
          uptimeSeconds: Math.max(0, Math.round((Date.now() - startedAt) / 1000)),
          timestamp: new Date().toISOString(),
        });
        return;
      }

      if (path === '/api/games') {
        if (method !== 'GET') {
          methodNotAllowed(res, 'GET');
          return;
        }
        const result = await gamesQueryService.list({
          limit: url.searchParams.get('limit'),
          offset: url.searchParams.get('offset'),
          store: url.searchParams.get('store'),
        });
        sendJson(res, 200, {
          data: result.items.map(serializeGame),
          pagination: {
            total: result.total,
            limit: result.limit,
            offset: result.offset,
            hasMore: result.hasMore,
          },
        });
        return;
      }

      if (path === '/api/games/refresh') {
        if (method !== 'POST') {
          methodNotAllowed(res, 'POST');
          return;
        }
        if (!isAuthorized(req, refreshToken)) {
          sendJson(res, 401, {
            error: { code: 'UNAUTHORIZED', message: 'Token de refresco inválido o ausente' },
          });
          return;
        }
        const summary = await freeGamesService.refresh();
        sendJson(res, 200, summary);
        return;
      }

      sendJson(res, 404, { error: { code: 'NOT_FOUND', message: `Ruta no encontrada: ${path}` } });
    } catch (error) {
      if (error instanceof ValidationError) {
        sendJson(res, 400, {
          error: { code: 'VALIDATION_ERROR', message: error.message, field: error.field },
        });
        return;
      }

      logger.error('Error interno manejando una petición HTTP', { error, method, path });
      sendJson(res, 500, {
        error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' },
      });
    }
  };
}

/**
 * Crea el servidor HTTP de la aplicación.
 *
 * @param {Parameters<typeof createRequestHandler>[0]} options
 */
export function createHttpServer(options) {
  const logger = options.logger ?? NOOP_LOGGER;
  const handler = createRequestHandler(options);

  return createServer((req, res) => {
    handler(req, res).catch((error) => {
      logger.error('Error no controlado en el servidor HTTP', { error });
      if (!res.headersSent) {
        sendJson(res, 500, {
          error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' },
        });
      } else {
        res.end();
      }
    });
  });
}
