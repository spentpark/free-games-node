import { randomUUID } from 'node:crypto';

import { RequestError } from '../lib/errors.js';

/** Cabeceras de seguridad equivalentes a Helmet (API JSON). */
export const SECURITY_HEADERS = Object.freeze({
  'Content-Security-Policy':
    "default-src 'self';base-uri 'self';font-src 'self' https: data:;form-action 'self';" +
    "frame-ancestors 'self';img-src 'self' data:;object-src 'none';script-src 'self';" +
    "script-src-attr 'none';style-src 'self' https: 'unsafe-inline';upgrade-insecure-requests",
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Origin-Agent-Cluster': '?1',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-DNS-Prefetch-Control': 'off',
  'X-Download-Options': 'noopen',
  'X-Frame-Options': 'SAMEORIGIN',
  'X-Permitted-Cross-Domain-Policies': 'none',
  'X-XSS-Protection': '0',
});

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,128}$/;
const LOCAL_ORIGIN_PATTERN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

/**
 * @param {{ setHeader: (name: string, value: string) => void }} res
 */
export function applySecurityHeaders(res) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    res.setHeader(name, value);
  }
}

/**
 * @param {{ setHeader: (name: string, value: string) => void }} res
 */
export function applyNoStore(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
}

/**
 * Acepta un `X-Request-Id` entrante seguro o genera un UUID; lo expone en la
 * respuesta.
 *
 * @param {{ headers?: Record<string, unknown> }} req
 * @param {{ setHeader: (name: string, value: string) => void }} res
 * @returns {string}
 */
export function applyRequestId(req, res) {
  const incoming = req?.headers?.['x-request-id'];
  const id =
    typeof incoming === 'string' && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();

  res.setHeader('X-Request-Id', id);
  return id;
}

/**
 * Añade `Server-Timing` y `X-Response-Time` justo antes de cerrar la respuesta.
 *
 * @param {{ headersSent?: boolean, end: Function, setHeader: Function }} res
 */
export function attachTiming(res) {
  const startedAt = process.hrtime.bigint();
  const originalEnd = res.end;

  res.end = function patchedEnd(...args) {
    if (!res.headersSent) {
      const totalMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      res.setHeader('Server-Timing', `total;dur=${totalMs.toFixed(1)}`);
      res.setHeader('X-Response-Time', `${totalMs.toFixed(1)}ms`);
    }

    return originalEnd.apply(this, args);
  };
}

/**
 * CORS con allowlist explícita. En desarrollo se aceptan además localhost y
 * 127.0.0.1 con cualquier puerto.
 *
 * @param {{ origins?: string[], nodeEnv?: string }} [options]
 */
export function createCors({ origins = [], nodeEnv = 'development' } = {}) {
  const allowedOrigins = new Set(origins);

  function isAllowed(origin) {
    if (!origin) {
      return true;
    }
    if (allowedOrigins.has(origin)) {
      return true;
    }
    return nodeEnv !== 'production' && LOCAL_ORIGIN_PATTERN.test(origin);
  }

  /**
   * Aplica cabeceras CORS. Devuelve `true` si ya respondió el preflight.
   *
   * @param {{ method?: string, headers?: Record<string, unknown> }} req
   * @param {{ setHeader: Function, statusCode?: number, end: Function }} res
   */
  function apply(req, res) {
    const origin = req?.headers?.origin;

    if (typeof origin === 'string') {
      res.setHeader('Vary', 'Origin');
      if (isAllowed(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
      }
    }

    if (String(req?.method ?? '').toUpperCase() === 'OPTIONS') {
      if (typeof origin === 'string' && isAllowed(origin)) {
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, HEAD, OPTIONS');
        // `apikey` es la cabecera que el frontend Ionic/angular añade a todas sus
        // peticiones; sin ella el navegador bloquea el preflight de CORS.
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, apikey');
        res.setHeader('Access-Control-Max-Age', '600');
      }
      res.statusCode = 204;
      res.setHeader('Content-Length', '0');
      res.end();
      return true;
    }

    return false;
  }

  return { isAllowed, apply };
}

/**
 * @param {{ headers?: Record<string, unknown>, socket?: { remoteAddress?: string } }} req
 * @param {boolean} [trustProxy]
 */
export function getClientIp(req, trustProxy = false) {
  if (trustProxy) {
    const forwarded = req?.headers?.['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim() !== '') {
      return forwarded.split(',')[0].trim();
    }
  }
  return req?.socket?.remoteAddress ?? 'unknown';
}

/**
 * Rate limiter en memoria por proceso/IP con cabeceras draft-7.
 *
 * @param {{ windowMs: number, max: number, now?: () => number }} options
 */
export function createRateLimiter({ windowMs, max, now = Date.now }) {
  const buckets = new Map();

  /**
   * @param {string} key
   */
  function check(key) {
    const currentTime = now();
    let bucket = buckets.get(key);

    if (!bucket || currentTime >= bucket.resetAt) {
      bucket = { count: 0, resetAt: currentTime + windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const allowed = bucket.count <= max;

    return {
      allowed,
      limit: max,
      remaining: Math.max(0, max - bucket.count),
      resetAt: bucket.resetAt,
      resetAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - currentTime) / 1000)),
    };
  }

  /**
   * @param {{ setHeader: Function }} res
   * @param {ReturnType<typeof check>} result
   * @param {{ retryAfter?: boolean }} [options]
   */
  function applyHeaders(res, result, { retryAfter = false } = {}) {
    res.setHeader('RateLimit-Limit', String(result.limit));
    res.setHeader('RateLimit-Remaining', String(result.remaining));
    res.setHeader('RateLimit-Reset', String(result.resetAfterSeconds));
    res.setHeader('RateLimit-Policy', `${result.limit};w=${Math.round(windowMs / 1000)}`);

    if (retryAfter && !result.allowed) {
      res.setHeader('Retry-After', String(result.resetAfterSeconds));
    }
  }

  return { check, applyHeaders };
}

/**
 * Lee y valida un cuerpo JSON con límite de tamaño (10 KB por defecto), como
 * `express.json({ limit: '10kb', strict: true })`.
 *
 * @param {{ headers?: Record<string, unknown>, [Symbol.asyncIterator]?: Function }} req
 * @param {{ maxBytes?: number }} [options]
 * @returns {Promise<Record<string, unknown>>}
 */
export async function readJsonBody(req, { maxBytes = 10 * 1024 } = {}) {
  const declaredLength = Number(req?.headers?.['content-length']);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new RequestError(413, 'El cuerpo de la petición es demasiado grande');
  }

  const chunks = [];
  let received = 0;

  for await (const chunk of req) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    received += buffer.length;
    if (received > maxBytes) {
      throw new RequestError(413, 'El cuerpo de la petición es demasiado grande');
    }
    chunks.push(buffer);
  }

  if (received === 0) {
    return {};
  }

  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RequestError(400, 'Petición inválida');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new RequestError(400, 'Petición inválida');
  }

  return parsed;
}
