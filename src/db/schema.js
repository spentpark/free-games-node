/**
 * DDL de la base de datos `game` de MariaDB.
 */

export const CREATE_TABLE_SQL = `CREATE TABLE IF NOT EXISTS free_games (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  store VARCHAR(32) NOT NULL COMMENT 'Identificador de la tienda (epic, steam, ...)',
  external_id VARCHAR(191) NOT NULL COMMENT 'Identificador del juego dentro de la tienda',
  title VARCHAR(512) NOT NULL,
  description TEXT NULL,
  store_url VARCHAR(1024) NULL,
  image_url VARCHAR(1024) NULL,
  original_price DECIMAL(10,2) NULL,
  sale_price DECIMAL(10,2) NULL,
  currency CHAR(3) NULL,
  starts_at DATETIME NULL COMMENT 'Inicio de la oferta gratuita',
  ends_at DATETIME NULL COMMENT 'Fin de la oferta gratuita',
  fetched_at DATETIME NOT NULL COMMENT 'Momento en que se guardó el juego',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_free_games_store_external (store, external_id),
  KEY idx_free_games_fetched_at (fetched_at),
  KEY idx_free_games_ends_at (ends_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

/**
 * @param {unknown} database
 * @returns {string}
 */
export function createDatabaseSql(database) {
  if (typeof database !== 'string' || !/^[A-Za-z0-9_]{1,64}$/.test(database)) {
    throw new Error('Nombre de base de datos inválido');
  }
  return `CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`;
}
