import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createDatabasePool } from '../../../src/db/pool.js';

const config = {
  db: {
    host: 'db.test',
    port: 3307,
    user: 'usuario',
    password: 'secreto',
    database: 'game',
    connectionLimit: 7,
    connectTimeout: 9000,
  },
};

describe('createDatabasePool', () => {
  test('traduce la configuración al pool de mariadb', () => {
    let received;
    const fakePool = { query: async () => [] };
    const pool = createDatabasePool({
      config,
      createPool: (options) => {
        received = options;
        return fakePool;
      },
    });

    assert.equal(pool, fakePool);
    assert.deepEqual(received, {
      host: 'db.test',
      port: 3307,
      user: 'usuario',
      password: 'secreto',
      database: 'game',
      connectionLimit: 7,
      connectTimeout: 9000,
      charset: 'utf8mb4',
      dateStrings: true,
    });
  });

  test('usa mariadb.createPool por defecto', () => {
    const pool = createDatabasePool({ config });
    assert.equal(typeof pool.query, 'function');
    assert.equal(typeof pool.end, 'function');
    return pool.end();
  });
});
