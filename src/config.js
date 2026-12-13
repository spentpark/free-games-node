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
    'https://store.steampowered.com/search/results/?query&start=0&count=100&sort_by=Price_ASC&specials=1&maxprice=free&category1=998&cc=us&l=en',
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
 * Carga y valida la configuración desde variables de entorno.
 *
 * @param {NodeJS.ProcessEnv|Record<string, string|undefined>} [env]
 */
export function loadConfig(env = process.env) {
  const refreshToken = readString(env, 'REFRESH_TOKEN', '');

  return {
    nodeEnv: readString(env, 'NODE_ENV', 'development'),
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
    },
    schedule: {
      enabled: readBoolean(env, 'SCHEDULE_ENABLED', true),
      hour: readInteger(env, 'SCHEDULE_HOUR', 13, { min: 0, max: 23 }),
      minute: readInteger(env, 'SCHEDULE_MINUTE', 0, { min: 0, max: 59 }),
      timeZone: readTimeZone(env),
      runOnStartup: readBoolean(env, 'RUN_ON_STARTUP', true),
    },
    providers: readProviders(env),
    refreshToken: refreshToken === '' ? null : refreshToken,
    http: {
      timeoutMs: readInteger(env, 'HTTP_TIMEOUT_MS', 15000, { min: 100, max: 120000 }),
      retries: readInteger(env, 'HTTP_RETRIES', 2, { min: 0, max: 10 }),
    },
    endpoints: readEndpoints(env),
  };
}
