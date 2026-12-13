import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { buildPaginatedResult } from '../../../src/services/pagination.js';

describe('buildPaginatedResult', () => {
  test('con total numérico devuelve la paginación exacta', () => {
    const result = buildPaginatedResult([{ id: 1 }], 25, 2, 10);

    assert.deepEqual(result, {
      data: [{ id: 1 }],
      pagination: {
        currentPage: 2,
        perPage: 10,
        totalRecords: 25,
        totalPages: 3,
      },
    });
  });

  test('sin total devuelve paginación aproximada y marca el flag', () => {
    const rows = Array.from({ length: 10 }, (_value, index) => ({ id: index + 1 }));

    const result = buildPaginatedResult(rows, null, 1, 10);

    assert.deepEqual(result.pagination, {
      currentPage: 1,
      perPage: 10,
      totalRecords: 11,
      totalPages: 2,
      totalIsApproximate: true,
    });
    assert.equal(result.data.length, 10);
  });

  test('sin total y última página no inventa páginas', () => {
    const result = buildPaginatedResult([{ id: 1 }], null, 3, 10);

    assert.deepEqual(result.pagination, {
      currentPage: 3,
      perPage: 10,
      totalRecords: 21,
      totalPages: 3,
      totalIsApproximate: true,
    });
  });

  test('tolera rows undefined', () => {
    const result = buildPaginatedResult(undefined, null, 1, 10);

    assert.deepEqual(result.data, []);
    assert.equal(result.pagination.totalRecords, 0);
    assert.equal(result.pagination.totalPages, 1);
  });
});
