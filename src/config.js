import { ConfigError } from './lib/errors.js';
import { LOG_LEVELS } from './logger.js';

/** Tiendas soportadas por el agregador. */
export const ALL_PROVIDER_IDS = Object.freeze([
  'epic',
  'steam',
  'gog',
  'ubisoft',
  'microsoft',
  'playstation',
  'nintendo',
  'amazon',
]);

/**
 * Endpoints públicos usados por cada provider. Se pueden sobreescribir con
 * variables de entorno para pruebas o despliegues alternativos.
 */
export const DEFAULT_ENDPOINTS = Object.freeze({
  epic: 'https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=US',
  steam:
    'https://store.steampowered.com/search/results/?query&start=0&count=100&sort_by=Price_ASC&specials=1&infinite=1&maxprice=free&cc=us&l=en',
  gog: 'https://catalog.gog.com/v1/catalog?limit=48&tags=freegame&productType=in:game&countryCode=US&locale=en-US',
  ubisoft: 'https://store.ubi.com/us/free-games/?start=0&sz=24&format=ajax',
  microsoft:
    'https://storeedgefd.dsx.mp.microsoft.com/v9.0/search?appVersion=22203.1401.2.0&market=US&locale=en-US&deviceFamily=Windows.Desktop&query=free%20game',
  gamerpower: 'https://www.gamerpower.com',
  amazonFeed: 'https://feed.eikowagenknecht.com/lootscraper_amazon_game.xml',
});

const ENDPOINT_ENV_VARS = Object.freeze({
  epic: 'EPIC_URL',
  steam: 'STEAM_URL',
  gog: 'GOG_URL',
  ubisoft: 'UBISOFT_URL',
  microsoft: 'MICROSOFT_URL',
  gamerpower: 'GAMERPOWER_URL',
  amazonFeed: 'LOOTSCRAPER_AMAZON_URL',
});

/** Orígenes permitidos por defecto (frontends del holding y desarrollo local). */
export const DEFAULT_CORS_ORIGINS = Object.freeze([
  'http://localhost:3003',
  'http://127.0.0.1:3003',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4200',
  'http://127.0.0.1:4200',
  'http://localhost:4300',
  'http://127.0.0.1:4300',
  'http://localhost:4000',
  'http://127.0.0.1:4000',
  'http://localhost:8065',
  'http://127.0.0.1:8065',
  'http://192.168.1.82:4200', // NOSONAR: frontend Ionic del holding sobre HTTP interno
  'http://200.83.105.123:4200', // NOSONAR: frontend Ionic del holding sobre HTTP interno
  'http://192.168.1.82:4300', // NOSONAR: frontend Angular del holding sobre HTTP interno
  'http://200.83.105.123:4300', // NOSONAR: frontend Angular del holding sobre HTTP interno
  'http://192.168.1.82:8065', // NOSONAR: frontend interno del holding sobre HTTP (TLS en el proxy)
  'http://200.83.105.123:8065', // NOSONAR: frontend interno del holding sobre HTTP (TLS en el proxy)
  'http://localhost',
  'https://tudominio.com',
]);

/** Tamaño máximo del cuerpo JSON aceptado por la API (10 KB, como Express). */
export const JSON_BODY_LIMIT_BYTES = 10 * 1024;

/** Longitud mínima recomendada del secreto HS256. */
export const MIN_JWT_SECRET_LENGTH = 32;

const DEFAULT_JWT_EXPIRES_IN = '1h';
const DEFAULT_JWT_ISSUER = 'rss-game-node';
const DEFAULT_JWT_AUDIENCE = 'rss-game-node-api';
const DEFAULT_AUTH_USERNAME = 'admin';
const DEFAULT_AUTH_ROLE = 'admin';
const DEFAULT_TRACES_SAMPLE_RATE = 0;

/**
 * @param {NodeJS.ProcessEnv|Record<string, string|undefined>} env
 * @param {string} key
 * @param {string} fallback
 */
function readString(env, key, fallback) {
  const raw = env[key];
  if (raw === undefined || raw === null) {
    return fallback;
  }
  const value = String(raw).trim();
  return value === '' ? fallback : value;
}

/**
 * @param {NodeJS.ProcessEnv|Record<string, string|undefined>} env
 * @param {string} key
 * @param {number} fallback
 * @param {{ min: number, max: number }} range
 */
function readInteger(env, key, fallback, { min, max }) {
  const raw = env[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return fallback;
  }

  const value = Number(String(raw).trim());
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ConfigError(key, `${key} debe ser un entero entre ${min} y ${max}`);
  }
  return value;
}

/**
 * @param {NodeJS.ProcessEnv|Record<string, string|undefined>} env
 * @param {string} key
 * @param {boolean} fallback
 */
function readBoolean(env, key, fallback) {
  const raw = env[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return fallback;
  }

  const value = String(raw).trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(value)) {
    return true;
  }
  if (['false', '0', 'no', 'off'].includes(value)) {
    return false;
  }
  throw new ConfigError(key, `${key} debe ser un booleano (true/false)`);
}

/**
 * @param {NodeJS.ProcessEnv|Record<string, string|undefined>} env
 */
function readProviders(env) {
  const raw = env.PROVIDERS;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return [...ALL_PROVIDER_IDS];
  }

  const providers = [];
  for (const value of String(raw).split(',')) {
    const provider = value.trim().toLowerCase();
    if (!provider) {
      continue;
    }
    if (!ALL_PROVIDER_IDS.includes(provider)) {
      throw new ConfigError(
        'PROVIDERS',
        `Provider desconocido: ${provider}. Válidos: ${ALL_PROVIDER_IDS.join(', ')}`,
      );
    }
    if (!providers.includes(provider)) {
      providers.push(provider);
    }
  }

  if (providers.length === 0) {
    throw new ConfigError('PROVIDERS', 'PROVIDERS debe incluir al menos un provider');
  }
  return providers;
}

/**
 * @param {NodeJS.ProcessEnv|Record<string, string|undefined>} env
 */
function readTimeZone(env) {
  const timeZone = readString(env, 'SCHEDULE_TIMEZONE', 'America/Santiago');
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date());
  } catch {
    throw new ConfigError('SCHEDULE_TIMEZONE', `Zona horaria IANA inválida: ${timeZone}`);
  }
  return timeZone;
}

/**
 * @param {NodeJS.ProcessEnv|Record<string, string|undefined>} env
 */
function readLogLevel(env) {
  const level = readString(env, 'LOG_LEVEL', 'info').toLowerCase();
  if (!LOG_LEVELS.includes(level)) {
    throw new ConfigError('LOG_LEVEL', `LOG_LEVEL inválido: ${level}`);
  }
  return level;
}

/**
 * @param {NodeJS.ProcessEnv|Record<string, string|undefined>} env
 */
function readDatabaseName(env) {
  const name = readString(env, 'DB_NAME', 'game');
  if (!/^[A-Za-z0-9_]{1,64}$/.test(name)) {
    throw new ConfigError('DB_NAME', 'DB_NAME solo admite letras, números y guiones bajos');
  }
  return name;
}

/**
 * @param {NodeJS.ProcessEnv|Record<string, string|undefined>} env
 * @param {string} envKey
 */
function readUrl(env, envKey) {
  const raw = env[envKey];
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return null;
  }
  const value = String(raw).trim();
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error('protocolo no permitido');
    }
    return value;
  } catch {
    throw new ConfigError(envKey, `${envKey} debe ser una URL http(s) válida`);
  }
}

/**
 * @param {NodeJS.ProcessEnv|Record<string, string|undefined>} env
 */
function readEndpoints(env) {
  const endpoints = { ...DEFAULT_ENDPOINTS };
  for (const [key, envKey] of Object.entries(ENDPOINT_ENV_VARS)) {
    const override = readUrl(env, envKey);
    if (override) {
      endpoints[key] = override;
    }
  }
  return Object.freeze(endpoints);
}

/**
 * @param {NodeJS.ProcessEnv|Record<string, string|undefined>} env
 */
function readCorsOrigins(env) {
  const raw = env.CORS_ORIGINS;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return [...DEFAULT_CORS_ORIGINS];
  }

  const origins = [];
  for (const value of String(raw).split(',')) {
    const origin = value.trim().replace(/\/+$/, '');
    if (!origin) {
      continue;
    }
    try {
      const parsed = new URL(origin);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('protocolo no permitido');
      }
    } catch {
      throw new ConfigError('CORS_ORIGINS', `Origen CORS inválido: ${origin}`);
    }
    if (!origins.includes(origin)) {
      origins.push(origin);
    }
  }

  if (origins.length === 0) {
    throw new ConfigError('CORS_ORIGINS', 'CORS_ORIGINS debe incluir al menos un origen');
  }
  return origins;
}

/**
 * Configuración JWT compartida con el resto de servicios del holding.
 * En producción falla cerrado si falta el secreto o el hash de la contraseña.
 *
 * @param {NodeJS.ProcessEnv|Record<string, string|undefined>} env
 * @param {string} nodeEnv
 */
function readAuthConfiguration(env, nodeEnv) {
  const jwtSecret = readString(env, 'JWT_SECRET', '');
  const passwordHash = readString(env, 'AUTH_PASSWORD_HASH', '');
  const configured = jwtSecret !== '' && passwordHash !== '';

  if (nodeEnv === 'production') {
    if (!jwtSecret) {
      throw new ConfigError('JWT_SECRET', 'JWT_SECRET es obligatorio en producción');
    }
    if (jwtSecret.length < MIN_JWT_SECRET_LENGTH) {
      throw new ConfigError(
        'JWT_SECRET',
        `JWT_SECRET debe tener al menos ${MIN_JWT_SECRET_LENGTH} caracteres en producción`,
      );
    }
    if (!passwordHash) {
      throw new ConfigError(
        'AUTH_PASSWORD_HASH',
        'AUTH_PASSWORD_HASH es obligatorio en producción',
      );
    }
  }

  return {
    jwtSecret,
    jwtExpiresIn: readString(env, 'JWT_EXPIRES_IN', DEFAULT_JWT_EXPIRES_IN),
    jwtIssuer: readString(env, 'JWT_ISSUER', DEFAULT_JWT_ISSUER),
    jwtAudience: readString(env, 'JWT_AUDIENCE', DEFAULT_JWT_AUDIENCE),
    username: readString(env, 'AUTH_USERNAME', DEFAULT_AUTH_USERNAME),
    role: readString(env, 'AUTH_ROLE', DEFAULT_AUTH_ROLE),
    passwordHash,
    configured,
  };
}

/**
 * @param {NodeJS.ProcessEnv|Record<string, string|undefined>} env
 */
function readSecurityConfiguration(env) {
  return {
    corsOrigins: readCorsOrigins(env),
    trustProxy: readBoolean(env, 'TRUST_PROXY', false),
    jsonBodyLimitBytes: JSON_BODY_LIMIT_BYTES,
    rateLimit: {
      apiWindowMs: readInteger(env, 'API_RATE_LIMIT_WINDOW_MS', 900000, {
        min: 1000,
        max: 86400000,
      }),
      apiMax: readInteger(env, 'API_RATE_LIMIT_MAX', 300, { min: 1, max: 100000 }),
      authWindowMs: readInteger(env, 'AUTH_RATE_LIMIT_WINDOW_MS', 900000, {
        min: 1000,
        max: 86400000,
      }),
      authMax: readInteger(env, 'AUTH_RATE_LIMIT_MAX', 5, { min: 1, max: 1000 }),
    },
  };
}

/**
 * DSN de Sentry: vacío desactiva la observabilidad (no se envía nada).
 * Se valida con el mismo formato que el SDK: `https://<publicKey>@<host>/<projectId>`
 * (publicKey alfanumérica, projectId numérico, host/path de self-hosted permitidos).
 *
 * @param {NodeJS.ProcessEnv|Record<string, string|undefined>} env
 */
function readSentryDsn(env) {
  const raw = env.SENTRY_DSN;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return '';
  }

  const value = String(raw).trim();
  const match = /^(https?):\/\/(\w+)@([\w.-]+)(?::\d+)?\/(.+)$/.exec(value);
  const projectId = match ? match[4].split('/').pop() : '';
  if (!match || !/^\d+$/.test(projectId)) {
    throw new ConfigError('SENTRY_DSN', 'SENTRY_DSN debe ser una URL de Sentry válida');
  }
  return value;
}

/**
 * @param {NodeJS.ProcessEnv|Record<string, string|undefined>} env
 */
function readTracesSampleRate(env) {
  const raw = env.SENTRY_TRACES_SAMPLE_RATE;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return DEFAULT_TRACES_SAMPLE_RATE;
  }

  const value = Number(String(raw).trim());
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new ConfigError(
      'SENTRY_TRACES_SAMPLE_RATE',
      'SENTRY_TRACES_SAMPLE_RATE debe ser un número entre 0 y 1',
    );
  }
  return value;
}

/**
 * Observabilidad opcional con Sentry. Sin DSN queda deshabilitada y todos los
 * hooks son no-op.
 *
 * @param {NodeJS.ProcessEnv|Record<string, string|undefined>} env
 * @param {string} nodeEnv
 */
function readSentryConfiguration(env, nodeEnv) {
  const dsn = readSentryDsn(env);

  return {
    dsn,
    enabled: dsn !== '' && readBoolean(env, 'SENTRY_ENABLED', true),
    environment: readString(env, 'SENTRY_ENVIRONMENT', nodeEnv),
    release: readString(env, 'SENTRY_RELEASE', '') || null,
    tracesSampleRate: readTracesSampleRate(env),
    debug: readBoolean(env, 'SENTRY_DEBUG', false),
  };
}

/**
 * Carga y valida la configuración desde variables de entorno.
 *
 * @param {NodeJS.ProcessEnv|Record<string, string|undefined>} [env]
 */
export function loadConfig(env = process.env) {
  const nodeEnv = readString(env, 'NODE_ENV', 'development');

  return {
    nodeEnv,
    logLevel: readLogLevel(env),
    server: {
      host: readString(env, 'HOST', '0.0.0.0'),
      port: readInteger(env, 'PORT', 3000, { min: 1, max: 65535 }),
    },
    db: {
      host: readString(env, 'DB_HOST', '127.0.0.1'),
      port: readInteger(env, 'DB_PORT', 3306, { min: 1, max: 65535 }),
      user: readString(env, 'DB_USER', 'freegames'),
      password: readString(env, 'DB_PASSWORD', ''),
      database: readDatabaseName(env),
      connectionLimit: readInteger(env, 'DB_CONNECTION_LIMIT', 5, { min: 1, max: 100 }),
      // El driver `mariadb` usa 1000 ms por defecto; en redes lentas o con el
      // host cargado el TCP+handshake puede tardar más y abortar el arranque.
      connectTimeout: readInteger(env, 'DB_CONNECT_TIMEOUT_MS', 20000, {
        min: 1000,
        max: 60000,
      }),
    },
    schedule: {
      enabled: readBoolean(env, 'SCHEDULE_ENABLED', true),
      hour: readInteger(env, 'SCHEDULE_HOUR', 13, { min: 0, max: 23 }),
      minute: readInteger(env, 'SCHEDULE_MINUTE', 0, { min: 0, max: 59 }),
      timeZone: readTimeZone(env),
      runOnStartup: readBoolean(env, 'RUN_ON_STARTUP', true),
    },
    providers: readProviders(env),
    auth: readAuthConfiguration(env, nodeEnv),
    security: readSecurityConfiguration(env),
    sentry: readSentryConfiguration(env, nodeEnv),
    http: {
      timeoutMs: readInteger(env, 'HTTP_TIMEOUT_MS', 15000, { min: 100, max: 120000 }),
      retries: readInteger(env, 'HTTP_RETRIES', 2, { min: 0, max: 10 }),
    },
    endpoints: readEndpoints(env),
  };
}
