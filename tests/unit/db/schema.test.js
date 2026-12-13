import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { CREATE_TABLE_SQL, createDatabaseSql } from '../../../src/db/schema.js';

describe('esquema de MariaDB', () => {
  test('define la tabla free_games con columnas, índices y restricciones', () => {
    assert.match(CREATE_TABLE_SQL, /CREATE TABLE IF NOT EXISTS free_games/);
    for (const column of [
      'id',
      'store',
      'external_id',
      'title',
      'description',
      'store_url',
      'image_url',
      'original_price',
      'sale_price',
      'currency',
      'starts_at',
      'ends_at',
      'fetched_at',
      'created_at',
      'updated_at',
    ]) {
      assert.match(CREATE_TABLE_SQL, new RegExp(`\\b${column}\\b`));
    }
    assert.match(CREATE_TABLE_SQL, /PRIMARY KEY \(id\)/);
    assert.match(CREATE_TABLE_SQL, /UNIQUE KEY uq_free_games_store_external \(store, external_id\)/);
    assert.match(CREATE_TABLE_SQL, /KEY idx_free_games_fetched_at \(fetched_at\)/);
    assert.match(CREATE_TABLE_SQL, /ENGINE=InnoDB DEFAULT CHARSET=utf8mb4/);
  });

  test('genera el CREATE DATABASE con el identificador escapado', () => {
    const sql = createDatabaseSql('game');

    assert.equal(
      sql,
      'CREATE DATABASE IF NOT EXISTS `game` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci',
    );
  });

  test('rechaza nombres de base de datos inseguros', () => {
    for (const name of ['', 'game; DROP DATABASE game', 'game-prueba', null, 42]) {
      assert.throws(() => createDatabaseSql(name), /nombre de base de datos/i);
    }
  });
});
