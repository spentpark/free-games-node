import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { ensureDatabase, migrateSchema } from '../../../src/db/migrate.js';
import { CREATE_TABLE_SQL } from '../../../src/db/schema.js';

const config = {
  db: {
    host: 'db.test',
    port: 3307,
    user: 'usuario',
    password: 'secreto',
    database: 'game',
    connectionLimit: 5,
    connectTimeout: 9000,
  },
};

function createLoggerSpy() {
  return {
    infos: [],
    info(message, fields) {
      this.infos.push({ message, fields });
    },
  };
}

describe('ensureDatabase', () => {
  test('crea la base de datos si no existe y cierra la conexión', async () => {
    const calls = [];
    const logger = createLoggerSpy();
    const connection = {
      query: async (sql) => calls.push(sql),
      end: async () => calls.push('END'),
    };
    let connectionOptions;

    await ensureDatabase({
      config,
      createConnection: async (options) => {
        connectionOptions = options;
        return connection;
      },
      logger,
    });

    assert.deepEqual(connectionOptions, {
      host: 'db.test',
      port: 3307,
      user: 'usuario',
      password: 'secreto',
      connectTimeout: 9000,
      charset: 'utf8mb4',
    });
    assert.deepEqual(calls, [
      'CREATE DATABASE IF NOT EXISTS `game` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci',
      'END',
    ]);
    assert.equal(logger.infos.length, 1);
  });

  test('cierra la conexión aunque falle la creación', async () => {
    let ended = false;
    const error = new Error('sin permisos');

    await assert.rejects(
      ensureDatabase({
        config,
        createConnection: async () => ({
          query: async () => {
            throw error;
          },
          end: async () => {
            ended = true;
          },
        }),
      }),
      (received) => received === error,
    );
    assert.equal(ended, true);
  });
});

describe('migrateSchema', () => {
  test('ejecuta el DDL de la tabla de juegos', async () => {
    const calls = [];
    const logger = createLoggerSpy();
    const pool = {
      query: async (sql) => {
        calls.push(sql);
      },
    };

    await migrateSchema({ pool, logger });

    assert.deepEqual(calls, [CREATE_TABLE_SQL]);
    assert.equal(logger.infos.length, 1);
  });

  test('propaga los errores de migración', async () => {
    const pool = {
      query: async () => {
        throw new Error('DDL inválido');
      },
    };

    await assert.rejects(migrateSchema({ pool }), /DDL inválido/);
  });
});
