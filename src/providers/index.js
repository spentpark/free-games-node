import { createEpicProvider } from './epic.js';
import { createSteamProvider } from './steam.js';
import { createGogProvider } from './gog.js';
import { createUbisoftProvider } from './ubisoft.js';
import { createMicrosoftProvider } from './microsoft.js';
import { createPlayStationProvider, createNintendoProvider } from './gamerpower.js';
import { createAmazonProvider } from './amazon.js';
import { NOOP_LOGGER } from './utils.js';

/**
 * Crea las instancias de providers habilitadas en la configuración.
 *
 * @param {{ config: { providers: string[], endpoints: Record<string, string> }, http: object, logger?: object }} options
 */
export function createProviders({ config, http, logger = NOOP_LOGGER }) {
  const { endpoints } = config;
  const factories = {
    epic: () => createEpicProvider({ http, endpoint: endpoints.epic, logger }),
    steam: () => createSteamProvider({ http, endpoint: endpoints.steam, logger }),
    gog: () => createGogProvider({ http, endpoint: endpoints.gog, logger }),
    ubisoft: () => createUbisoftProvider({ http, endpoint: endpoints.ubisoft, logger }),
    microsoft: () => createMicrosoftProvider({ http, endpoint: endpoints.microsoft, logger }),
    playstation: () => createPlayStationProvider({ http, baseUrl: endpoints.gamerpower, logger }),
    nintendo: () => createNintendoProvider({ http, baseUrl: endpoints.gamerpower, logger }),
    amazon: () => createAmazonProvider({ http, endpoint: endpoints.amazonFeed, logger }),
  };

  return config.providers.map((providerId) => factories[providerId]());
}
