import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

import {
  JWT_ALGORITHM,
  createAuthService,
  safeEqual,
} from '../../../src/auth/service.js';

const PASSWORD = 'test-password-123';
const PASSWORD_HASH = bcrypt.hashSync(PASSWORD, 4);
const JWT_SECRET = 'secreto-de-test-con-mas-de-32-caracteres-1234';
const JWT_ISSUER = 'rss-game-node';
const JWT_AUDIENCE = 'rss-game-node-api';

function buildAuth(overrides = {}) {
  return {
    jwtSecret: JWT_SECRET,
    jwtExpiresIn: '1h',
    jwtIssuer: JWT_ISSUER,
    jwtAudience: JWT_AUDIENCE,
    username: 'admin',
    role: 'admin',
    passwordHash: PASSWORD_HASH,
    configured: true,
    ...overrides,
  };
}

function createService(overrides = {}) {
  return createAuthService({ auth: buildAuth(overrides) });
}

describe('createAuthService.login', () => {
  test('acepta el usuario y la contraseña correctos', async () => {
    const service = createService();

    assert.deepEqual(await service.login('admin', PASSWORD), {
      username: 'admin',
      role: 'admin',
    });
  });

  test('rechaza contraseña incorrecta, usuario incorrecto o valores no textuales', async () => {
    const service = createService();

    assert.equal(await service.login('admin', 'incorrecta'), null);
    assert.equal(await service.login('otro', PASSWORD), null);
    assert.equal(await service.login(undefined, PASSWORD), null);
    assert.equal(await service.login('admin', undefined), null);
  });

  test('rechaza el login si no hay hash de contraseña configurado', async () => {
    const service = createService({ passwordHash: '' });

    assert.equal(await service.login('admin', PASSWORD), null);
  });

  test('no propaga errores de bcrypt (los trata como credenciales inválidas)', async () => {
    const service = createAuthService({
      auth: buildAuth(),
      bcryptImpl: {
        compare: async () => {
          throw new Error('bcrypt roto');
        },
      },
    });

    assert.equal(await service.login('admin', PASSWORD), null);
  });
});

describe('createAuthService tokens', () => {
  test('emite un JWT HS256 con subject, rol, issuer y audience correctos', () => {
    const service = createService();
    const session = service.issueToken({ username: 'admin', role: 'admin' });

    assert.equal(session.tokenType, 'Bearer');
    assert.equal(typeof session.token, 'string');
    assert.ok(new Date(session.expiresAt).getTime() > Date.now());

    const payload = jwt.verify(session.token, JWT_SECRET, {
      algorithms: [JWT_ALGORITHM],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
    assert.equal(payload.sub, 'admin');
    assert.equal(payload.role, 'admin');
    assert.equal(payload.iss, JWT_ISSUER);
    assert.equal(payload.aud, JWT_AUDIENCE);
    assert.ok(payload.exp > payload.iat);
  });

  test('verifica un token emitido y devuelve username y rol', () => {
    const service = createService();
    const { token } = service.issueToken({ username: 'admin', role: 'admin' });

    assert.deepEqual(service.verifyToken(token), { username: 'admin', role: 'admin' });
  });

  test('rechaza tokens inválidos, expirados o firmados con otro secreto', () => {
    const service = createService();
    const expired = jwt.sign({ role: 'admin' }, JWT_SECRET, {
      subject: 'admin',
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      expiresIn: -60,
    });
    const otherSecret = jwt.sign({ role: 'admin' }, `${JWT_SECRET}-otro`, {
      subject: 'admin',
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });

    for (const token of ['no-es-un-token', expired, otherSecret]) {
      assert.throws(() => service.verifyToken(token), /jwt|token|invalid|expired/i);
    }
  });

  test('rechaza tokens con issuer o audience distintos', () => {
    const service = createService();
    const wrongIssuer = jwt.sign({ role: 'admin' }, JWT_SECRET, {
      subject: 'admin',
      issuer: 'otro-servicio',
      audience: JWT_AUDIENCE,
    });
    const wrongAudience = jwt.sign({ role: 'admin' }, JWT_SECRET, {
      subject: 'admin',
      issuer: JWT_ISSUER,
      audience: 'otra-api',
    });

    assert.throws(() => service.verifyToken(wrongIssuer));
    assert.throws(() => service.verifyToken(wrongAudience));
  });

  test('rechaza tokens sin subject o sin role', () => {
    const service = createService();
    const noRole = jwt.sign({}, JWT_SECRET, {
      subject: 'admin',
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
    const noSubject = jwt.sign({ role: 'admin' }, JWT_SECRET, {
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });

    assert.throws(() => service.verifyToken(noRole), /payload/i);
    assert.throws(() => service.verifyToken(noSubject), /payload/i);
  });

  test('lanza si se intenta emitir sin JWT_SECRET', () => {
    const service = createService({ jwtSecret: '' });

    assert.throws(() => service.issueToken({ username: 'admin', role: 'admin' }), /JWT_SECRET/);
  });

  test('verificar sin secreto también falla', () => {
    const service = createService({ jwtSecret: '' });

    assert.throws(() => service.verifyToken('abc.def.ghi'));
  });
});

describe('safeEqual', () => {
  test('compara cadenas en tiempo constante', () => {
    assert.equal(safeEqual('admin', 'admin'), true);
    assert.equal(safeEqual('admin', 'otro'), false);
    assert.equal(safeEqual('', ''), true);
    assert.equal(safeEqual('admin', undefined), false);
    assert.equal(safeEqual(42, 'admin'), false);
  });
});

describe('createAuthService validación', () => {
  test('exige una configuración de autenticación', () => {
    assert.throws(() => createAuthService({}), /auth/i);
    assert.throws(() => createAuthService({ auth: null }), /auth/i);
  });

  test('expone el algoritmo HS256', () => {
    assert.equal(JWT_ALGORITHM, 'HS256');
  });
});
