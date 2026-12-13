/**
 * Smoke test manual contra las APIs reales (no toca MariaDB):
 *   npm run smoke
 *
 * Imprime cuántos juegos gratuitos devuelve cada provider y algunos ejemplos.
 */
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import { createHttpClient } from '../src/lib/http-client.js';
import { createProviders } from '../src/providers/index.js';

const config = loadConfig(process.env);
const logger = createLogger({ level: process.env.LOG_LEVEL ?? 'warn' });
const http = createHttpClient({
  timeoutMs: config.http.timeoutMs,
  retries: config.http.retries,
  logger,
});
const providers = createProviders({ config, http, logger });

console.log(`Smoke test de ${providers.length} providers (${process.version})`);

const results = await Promise.allSettled(
  providers.map(async (provider) => {
    const startedAt = Date.now();
    const games = await provider.fetchFreeGames();
    return { provider, games, durationMs: Date.now() - startedAt };
  }),
);

let okCount = 0;

for (const result of results) {
  if (result.status === 'fulfilled') {
    okCount += 1;
    const { provider, games, durationMs } = result.value;
    console.log(`\n✔ ${provider.id} (${provider.name}): ${games.length} juegos en ${durationMs} ms`);
    for (const game of games.slice(0, 3)) {
      console.log(`   - ${game.title}`);
    }
  } else {
    console.error(`\n✖ ${result.reason?.provider ?? 'provider'}: ${result.reason?.message}`);
  }
}

console.log(`\n${okCount}/${providers.length} providers respondieron correctamente`);
if (okCount === 0) {
  process.exitCode = 1;
}
