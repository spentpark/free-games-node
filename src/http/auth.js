/**
 * Utilidades de autenticación para el servidor HTTP sin framework.
 */

// `\S+` evita el backtracking ambiguo: un token Bearer nunca contiene espacios.
const BEARER_PATTERN = /^Bearer\s+(\S+)$/i;

/**
 * Extrae el token de `Authorization: Bearer <token>`.
 *
 * @param {{ headers?: Record<string, unknown> } | null | undefined} req
 * @returns {string|null}
 */
export function extractBearerToken(req) {
  const header = req?.headers?.authorization;

  if (typeof header !== 'string') {
    return null;
  }

  const match = BEARER_PATTERN.exec(header);
  return match ? match[1].trim() : null;
}

/**
 * Verifica el token Bearer y devuelve `{ username, role }` o `null`.
 *
 * <p>No se registra el motivo del fallo para no filtrar detalles del token.</p>
 *
 * @param {{ headers?: Record<string, unknown> }} req
 * @param {{ verifyToken: (token: string) => { username: string, role: string } }} authService
 */
export function authenticateRequest(req, authService) {
  const token = extractBearerToken(req);

  if (!token) {
    return null;
  }

  try {
    return authService.verifyToken(token);
  } catch {
    return null;
  }
}

/**
 * @param {{ role?: string } | null} auth
 * @param {string} role
 */
export function hasRole(auth, role) {
  return Boolean(auth) && auth.role === role;
}
