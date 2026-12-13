import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { mapWithConcurrency } from '../../../src/lib/concurrency.js';

describe('mapWithConcurrency', () => {
  test('procesa todos los elementos respetando el límite de concurrencia', async () => {
    let active = 0;
    let maxActive = 0;

    const results = await mapWithConcurrency([1, 2, 3, 4, 5, 6], 2, async (item) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return item * 2;
    });

    assert.deepEqual(results, [2, 4, 6, 8, 10, 12]);
    assert.equal(maxActive, 2);
  });

  test('preserva el orden de entrada', async () => {
    const results = await mapWithConcurrency([30, 10, 20], 3, async (item) => {
      await new Promise((resolve) => setTimeout(resolve, item));
      return item;
    });

    assert.deepEqual(results, [30, 10, 20]);
  });

  test('acepta una lista vacía', async () => {
    const results = await mapWithConcurrency([], 2, async () => 1);
    assert.deepEqual(results, []);
  });

  test('valida el parámetro de concurrencia', async () => {
    await assert.rejects(mapWithConcurrency([1], 0, async () => 1), RangeError);
    await assert.rejects(mapWithConcurrency([1], 1.5, async () => 1), RangeError);
  });
});
