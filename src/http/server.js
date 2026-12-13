import { createServer } from 'node:http';

import { serializeGame } from '../domain/game.js';
import { ValidationError, RequestError } from '../lib/errors.js';
import {
  QUERY_TIMEOUT_MESSAGE,
  RETRY_AFTER_SECONDS,
  SERVICE_UNAVAILABLE_MESSAGE,
  isDatabaseUnavailable,
  isQueryTimeout,
} from '../lib/db-errors.js';
import { NOOP_LOGGER } from '../logger.js';
import { NOOP_ERROR_TRACKER } from '../observability/sentry.js';
import { authenticateRequest, hasRole } from './auth.js';
import {
  applyNoStore,
  applyRequestId,
  applySecurityHeaders,
  attachTiming,
  createCors,
  createRateLimiter,
  getClientIp,
  readJsonBody,
} from './security.js';

const MAX_USERNAME_LENGTH = 100;
const MAX_PASSWORD_LENGTH = 200;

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
  res.setHeader('Allow', allowed);
  sendJson(res, 405, { error: 'Método no permitido' });
}

/**
 * @param {import('node:http').ServerResponse} res
 */
function sendUnauthorized(res) {
  res.setHeader('WWW-Authenticate', 'Bearer');
  sendJson(res, 401, { error: 'No autorizado' });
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
 * @param {string} method
 * @param {string} allowed Comma-separated list.
 */
function isMethodAllowed(method, allowed) {
  const methods = allowed.split(',').map((value) => value.trim());
  return methods.includes(method) || (method === 'HEAD' && methods.includes('GET'));
}

/**
 * Crea el handler de peticiones HTTP (exportado para pruebas unitarias).
 *
 * @param {{
 *   gamesQueryService: { list: Function },
 *   freeGamesService: { refresh: Function },
 *   authService: { login: Function, issueToken: Function, verifyToken: Function },
 *   security?: {
 *     corsOrigins?: string[],
 *     trustProxy?: boolean,
 *     jsonBodyLimitBytes?: number,
 *     rateLimit?: { apiWindowMs: number, apiMax: number, authWindowMs: number, authMax: number },
 *   },
 *   nodeEnv?: string,
 *   logger?: object,
 *   errorTracker?: { captureException: (error: unknown, context?: object) => boolean },
 *   version?: string,
 *   startedAt?: number,
 *   now?: () => number,
 * }} options
 */
export function createRequestHandler({
  gamesQueryService,
  freeGamesService,
  authService,
  security = {},
  nodeEnv = 'development',
  logger = NOOP_LOGGER,
  errorTracker = NOOP_ERROR_TRACKER,
  version = '1.0.0',
  startedAt = Date.now(),
  now = Date.now,
}) {
  if (!gamesQueryService || typeof gamesQueryService.list !== 'function') {
    throw new Error('createHttpServer requiere gamesQueryService');
  }
  if (!freeGamesService || typeof freeGamesService.refresh !== 'function') {
    throw new Error('createHttpServer requiere freeGamesService');
  }
  if (
    !authService ||
    typeof authService.login !== 'function' ||
    typeof authService.issueToken !== 'function' ||
    typeof authService.verifyToken !== 'function'
  ) {
    throw new Error('createHttpServer requiere authService');
  }

  const {
    corsOrigins = [],
    trustProxy = false,
    jsonBodyLimitBytes = 10 * 1024,
    rateLimit: rateLimitConfig = {},
  } = security;

  const cors = createCors({ origins: corsOrigins, nodeEnv });
  const apiLimiter = createRateLimiter({
    windowMs: rateLimitConfig.apiWindowMs ?? 15 * 60 * 1000,
    max: rateLimitConfig.apiMax ?? 300,
    now,
  });
  const authLimiter = createRateLimiter({
    windowMs: rateLimitConfig.authWindowMs ?? 15 * 60 * 1000,
    max: rateLimitConfig.authMax ?? 5,
    now,
  });

  return async function handleRequest(req, res) {
    attachTiming(res);
    applySecurityHeaders(res);
    const requestId = applyRequestId(req, res);

    try {
      if (cors.apply(req, res)) {
        return;
      }

      let url;
      try {
        url = new URL(req.url ?? '/', 'http://localhost');
      } catch {
        sendJson(res, 400, { error: 'Petición inválida' });
        return;
      }

      const path = normalizePath(url.pathname);
      const method = String(req.method ?? 'GET').toUpperCase();
      const clientIp = getClientIp(req, trustProxy);
      const isApiRoute = path === '/api' || path.startsWith('/api/');

      if (isApiRoute) {
        const apiResult = apiLimiter.check(clientIp);
        apiLimiter.applyHeaders(res, apiResult, { retryAfter: true });
        if (!apiResult.allowed) {
          sendJson(res, 429, { error: 'Demasiadas solicitudes. Inténtalo más tarde.' });
          return;
        }
      }

      if (path === '/health') {
        if (!isMethodAllowed(method, 'GET, HEAD')) {
          methodNotAllowed(res, 'GET, HEAD');
          return;
        }
        sendJson(res, 200, {
          status: 'ok',
          version,
          auth: 'jwt',
          uptimeSeconds: Math.max(0, Math.round((Date.now() - startedAt) / 1000)),
          timestamp: new Date().toISOString(),
        });
        return;
      }

      if (path === '/api/auth/login') {
        if (!isMethodAllowed(method, 'POST')) {
          methodNotAllowed(res, 'POST');
          return;
        }

        const authResult = authLimiter.check(clientIp);
        authLimiter.applyHeaders(res, authResult, { retryAfter: true });
        if (!authResult.allowed) {
          sendJson(res, 429, {
            error: 'Demasiados intentos de inicio de sesión. Inténtalo más tarde.',
          });
          return;
        }

        const body = await readJsonBody(req, { maxBytes: jsonBodyLimitBytes });
        const username = typeof body.username === 'string' ? body.username : '';
        const password = typeof body.password === 'string' ? body.password : '';

        if (!username || !password) {
          sendJson(res, 400, { error: 'Usuario y contraseña son obligatorios' });
          return;
        }
        if (username.length > MAX_USERNAME_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
          sendJson(res, 400, { error: 'Credenciales inválidas' });
          return;
        }

        const user = await authService.login(username, password);
        if (!user) {
          sendJson(res, 401, { error: 'Credenciales inválidas' });
          return;
        }

        const session = authService.issueToken(user);
        applyNoStore(res);
        sendJson(res, 200, {
          token: session.token,
          tokenType: session.tokenType,
          expiresAt: session.expiresAt,
        });
        return;
      }

      if (path === '/api/auth/me') {
        if (!isMethodAllowed(method, 'GET, HEAD')) {
          methodNotAllowed(res, 'GET, HEAD');
          return;
        }

        const auth = authenticateRequest(req, authService);
        if (!auth) {
          sendUnauthorized(res);
          return;
        }

        applyNoStore(res);
        sendJson(res, 200, auth);
        return;
      }

      if (path === '/api/games') {
        if (!isMethodAllowed(method, 'GET, HEAD')) {
          methodNotAllowed(res, 'GET, HEAD');
          return;
        }

        const auth = authenticateRequest(req, authService);
        if (!auth) {
          sendUnauthorized(res);
          return;
        }

        const result = await gamesQueryService.list({
          page: url.searchParams.get('page'),
          limit: url.searchParams.get('limit'),
          store: url.searchParams.get('store'),
        });

        sendJson(res, 200, {
          data: result.data.map(serializeGame),
          pagination: result.pagination,
        });
        return;
      }

      if (path === '/api/games/refresh') {
        if (!isMethodAllowed(method, 'POST')) {
          methodNotAllowed(res, 'POST');
          return;
        }

        const auth = authenticateRequest(req, authService);
        if (!auth) {
          sendUnauthorized(res);
          return;
        }
        if (!hasRole(auth, 'admin')) {
          sendJson(res, 403, { error: 'Acceso denegado' });
          return;
        }

        const summary = await freeGamesService.refresh();
        sendJson(res, 200, summary);
        return;
      }

      sendJson(res, 404, { error: 'Ruta no encontrada' });
    } catch (error) {
      if (error instanceof RequestError) {
        sendJson(res, error.status, { error: error.message });
        return;
      }

      if (error instanceof ValidationError) {
        sendJson(res, 400, { error: error.message });
        return;
      }

      if (isQueryTimeout(error)) {
        logger.error('Consulta demasiado lenta', {
          requestId,
          method: req.method,
          path: req.url,
          error,
        });
        errorTracker.captureException(error, {
          requestId,
          method: req.method,
          path: req.url,
          status: 504,
          source: 'http',
        });
        sendJson(res, 504, { error: QUERY_TIMEOUT_MESSAGE });
        return;
      }

      if (isDatabaseUnavailable(error)) {
        logger.error('Base de datos no disponible', {
          requestId,
          method: req.method,
          path: req.url,
          error,
        });
        errorTracker.captureException(error, {
          requestId,
          method: req.method,
          path: req.url,
          status: 503,
          source: 'http',
        });
        res.setHeader('Retry-After', String(RETRY_AFTER_SECONDS));
        sendJson(res, 503, { error: SERVICE_UNAVAILABLE_MESSAGE });
        return;
      }

      logger.error('Error interno manejando una petición HTTP', {
        requestId,
        method: req.method,
        path: req.url,
        error,
      });
      errorTracker.captureException(error, {
        requestId,
        method: req.method,
        path: req.url,
        status: 500,
        source: 'http',
      });
      sendJson(res, 500, { error: 'Error interno del servidor' });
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
  const errorTracker = options.errorTracker ?? NOOP_ERROR_TRACKER;
  const handler = createRequestHandler(options);

  return createServer((req, res) => {
    handler(req, res).catch((error) => {
      logger.error('Error no controlado en el servidor HTTP', { error });
      errorTracker.captureException(error, { source: 'http-outer', status: 500 });
      if (!res.headersSent) {
        sendJson(res, 500, { error: 'Error interno del servidor' });
      } else {
        res.end();
      }
    });
  });
}
