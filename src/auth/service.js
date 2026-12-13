import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

export const JWT_ALGORITHM = 'HS256';

/**
 * Comparación de cadenas en tiempo constante (evita filtrar el usuario por
 * diferencias de tiempo). Se comparan los SHA-256 para que la longitud no
 * influya en `timingSafeEqual`.
 *
 * @param {unknown} left
 * @param {unknown} right
 */
export function safeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') {
    return false;
  }

  const leftHash = crypto.createHash('sha256').update(left).digest();
  const rightHash = crypto.createHash('sha256').update(right).digest();

  return crypto.timingSafeEqual(leftHash, rightHash);
}

/**
 * Servicio de autenticación JWT compatible con backend-node20/rss-game-node:
 * mismo secreto HS256, `issuer`, `audience` y claim `role`, por lo que un token
 * emitido por otro servicio del holding también es válido aquí.
 *
 * @param {{
 *   auth: {
 *     jwtSecret: string,
 *     jwtExpiresIn: string,
 *     jwtIssuer: string,
 *     jwtAudience: string,
 *     username: string,
 *     role: string,
 *     passwordHash: string,
 *   },
 *   bcryptImpl?: { compare: (data: string, hash: string) => Promise<boolean> },
 *   jwtImpl?: { sign: Function, verify: Function, decode: Function },
 * }} options
 */
export function createAuthService({ auth, bcryptImpl = bcrypt, jwtImpl = jwt } = {}) {
  if (!auth || typeof auth !== 'object') {
    throw new Error('createAuthService requiere la configuración de autenticación');
  }

  const { jwtSecret, jwtExpiresIn, jwtIssuer, jwtAudience, username, role, passwordHash } = auth;

  /**
   * @param {{ username: string, role: string }} user
   */
  function issueToken(user) {
    if (!jwtSecret) {
      throw new Error('JWT_SECRET no está configurado');
    }

    const token = jwtImpl.sign({ role: user.role }, jwtSecret, {
      algorithm: JWT_ALGORITHM,
      expiresIn: jwtExpiresIn,
      issuer: jwtIssuer,
      audience: jwtAudience,
      subject: user.username,
    });
    const payload = jwtImpl.decode(token);

    return {
      token,
      tokenType: 'Bearer',
      expiresAt: new Date(payload.exp * 1000).toISOString(),
    };
  }

  /**
   * Valida el usuario/contraseña de servicio contra el hash bcrypt configurado.
   * Se compara el hash incluso si el usuario no coincide para no filtrar por
   * tiempos de respuesta.
   *
   * @param {unknown} usernameInput
   * @param {unknown} passwordInput
   * @returns {Promise<{ username: string, role: string }|null>}
   */
  async function login(usernameInput, passwordInput) {
    if (!passwordHash) {
      return null;
    }

    const password = typeof passwordInput === 'string' ? passwordInput : '';
    const passwordMatches = await bcryptImpl.compare(password, passwordHash).catch(() => false);
    const usernameMatches = safeEqual(usernameInput, username);

    if (!passwordMatches || !usernameMatches) {
      return null;
    }

    return { username, role };
  }

  /**
   * Verifica firma, algoritmo, issuer, audience y expiración.
   *
   * @param {string} token
   * @returns {{ username: string, role: string }}
   */
  function verifyToken(token) {
    const payload = jwtImpl.verify(token, jwtSecret, {
      algorithms: [JWT_ALGORITHM],
      issuer: jwtIssuer,
      audience: jwtAudience,
    });

    if (!payload || typeof payload.sub !== 'string' || typeof payload.role !== 'string') {
      throw new Error('Payload del token incompleto');
    }

    return { username: payload.sub, role: payload.role };
  }

  return { issueToken, login, verifyToken };
}
