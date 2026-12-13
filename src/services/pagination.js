/**
 * Contrato uniforme de paginación, idéntico al de `backend-node20`:
 *
 * ```json
 * {
 *   "data": [...],
 *   "pagination": {
 *     "currentPage": 2,
 *     "perPage": 10,
 *     "totalRecords": 25,
 *     "totalPages": 3
 *   }
 * }
 * ```
 *
 * Si el total no está disponible (p. ej. COUNT con timeout), la paginación se
 * marca como aproximada con `totalIsApproximate: true`.
 *
 * @param {unknown} rows
 * @param {number|null} total
 * @param {number} page
 * @param {number} limit
 */
export function buildPaginatedResult(rows, total, page, limit) {
  const data = Array.isArray(rows) ? rows : [];

  if (Number.isFinite(total)) {
    return {
      data,
      pagination: {
        currentPage: page,
        perPage: limit,
        totalRecords: total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  const hasMore = data.length >= limit;
  const totalRecords = (page - 1) * limit + data.length + (hasMore ? 1 : 0);

  return {
    data,
    pagination: {
      currentPage: page,
      perPage: limit,
      totalRecords,
      totalPages: hasMore ? page + 1 : page,
      totalIsApproximate: true,
    },
  };
}
