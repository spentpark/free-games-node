import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createProviders } from '../../../src/providers/index.js';
import { loadConfig } from '../../../src/config.js';

function readFixture(name) {
  return readFileSync(fileURLToPath(new URL(`../../fixtures/${name}`, import.meta.url)), 'utf8');
}

const epicFixture = JSON.parse(readFixture('epic.json'));
const amazonFixture = readFixture('amazon.xml');
const gamerpowerFixture = JSON.parse(readFixture('gamerpower.json'));

describe('createProviders', () => {
  test('crea solo los providers habilitados y los cablea a sus endpoints', async () => {
    const endpoints = {
      epic: 'https://epic.test/api',
      gamerpower: 'https://gp.test',
      amazonFeed: 'https://feed.test/amazon.xml',
    };
    const config = { providers: ['epic', 'nintendo', 'amazon'], endpoints };
    const calls = [];
    const http = {
      getJson: async (url) => {
        calls.push(url);
        if (url === endpoints.epic) {
          return epicFixture;
        }
        return gamerpowerFixture;
      },
      getText: async (url) => {
        calls.push(url);
        return amazonFixture;
      },
    };

    const providers = createProviders({ config, http });

    assert.deepEqual(
      providers.map((provider) => provider.id),
      ['epic', 'nintendo', 'amazon'],
    );

    const results = await Promise.all(providers.map((provider) => provider.fetchFreeGames()));

    assert.equal(results[0].length, 2);
    assert.equal(results[1].length, 3);
    assert.equal(results[2].length, 2);
    assert.ok(calls.includes(endpoints.epic));
    assert.ok(calls.includes(endpoints.amazonFeed));
    assert.ok(calls.includes(`${endpoints.gamerpower}/api/giveaways?platform=switch&type=game`));
  });

  test('la configuración por defecto crea los ocho providers', () => {
    const config = loadConfig({});
    const http = { getJson: async () => ({}), getText: async () => '' };
    const providers = createProviders({ config, http });

    assert.equal(providers.length, 8);
    assert.deepEqual(
      providers.map((provider) => provider.id),
      ['epic', 'steam', 'gog', 'ubisoft', 'microsoft', 'playstation', 'nintendo', 'amazon'],
    );
    for (const provider of providers) {
      assert.equal(typeof provider.fetchFreeGames, 'function');
    }
  });

  test('devuelve [] si no hay providers habilitados', () => {
    assert.deepEqual(createProviders({ config: { providers: [], endpoints: {} }, http: {} }), []);
  });
});
