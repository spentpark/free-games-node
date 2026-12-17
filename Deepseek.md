# free-games-node — Agregador de juegos gratis

Servicio en **Node.js 24 (LTS)** que obtiene los juegos gratis de ocho tiendas
(Epic Games Store, Steam, GOG, Ubisoft Store, Microsoft Store, PlayStation Store,
Nintendo Store y Amazon Games), los guarda en la base de datos **`game` de
MariaDB** y los expone por HTTP **protegido con JWT**.

Incluye endurecimiento HTTP equivalente a `backend-node20` (Helmet-like, CORS,
rate limiting, límite de body JSON, request-id, errores 401/403/405/413/429/503/504),
login JWT compartido con el resto del holding y **Dockerfile** de producción.

Se desarrolló con **TDD** usando el runner nativo `node:test`, `fetch` nativo y
solo las dependencias imprescindibles: driver de MariaDB, `jsonwebtoken` y
`bcryptjs`.

---

## 1. Funcionalidades solicitadas

| # | Requisito | Implementación |
|---|-----------|----------------|
| 1 | Obtener juegos gratis de Epic, Steam, Ubisoft, Microsoft, PlayStation, Nintendo, GOG y Amazon | `src/providers/*` — 8 providers con contrato común `fetchFreeGames()` |
| 1 | Guardarlos en la base de datos `game` de MariaDB y crear la tabla necesaria | `src/db/schema.js`, `src/db/migrate.js`, `src/db/games-repository.js` — crea la base `game` y la tabla `free_games` si no existen |
| 1 | Ejecutar todos los días a las 13:00 | `DailyScheduler` + `computeNextRunAt` (zona horaria configurable, por defecto `America/Santiago`) |
| 1 | Ejecutar también al levantar la aplicación | `RUN_ON_STARTUP=true` → `FreeGamesService.refresh()` en `app.start()` |
| 2 | Servicio que liste los juegos guardados del más reciente al más antiguo | `GamesQueryService` + `GET /api/games` (`ORDER BY fetched_at DESC, id DESC`) |
| 3 | Crear `Deepseek.md` | Este documento |
| 4 | Pruebas unitarias con cobertura de 92% | 313 pruebas unitarias; **99.59% líneas, 97.37% ramas, 97.78% funciones** |
| 5 | JWT y seguridad como `backend-node20` | `src/auth/service.js`, `src/http/auth.js`, `src/http/security.js`, `src/lib/db-errors.js`, configuración en `src/config.js` |
| 6 | Dockerfile | `Dockerfile` + `.dockerignore` (imagen multi-stage implícita en capas, usuario no-root, healthcheck) |
| 7 | Sentry opcional | `src/observability/sentry.js` + `SENTRY_*` en `.env.example`; deshabilitado sin `SENTRY_DSN` |

---

## 2. Stack y decisiones técnicas

- **Node.js 24.20.0** (LTS) con ESM, `fetch` nativo, `AbortController`,
  `Intl.DateTimeFormat`, `node:test`, `node:http`.
- **MariaDB 11/12** mediante el driver oficial `mariadb`.
- **JWT**: `jsonwebtoken` (HS256) y `bcryptjs` para verificar el hash de la
  contraseña del usuario de servicio.
- **Observabilidad opcional**: `@sentry/node` para errores 5xx, arranque y
  scheduler; sin `SENTRY_DSN` el SDK no se inicializa (no-op).
- **Seguridad sin Express**: el servidor HTTP usa `node:http` con middlewares
  propios (equivalentes a Helmet/CORS/express-rate-limit/express.json) para
  mantener el proyecto framework-agnóstico y 100% testeable.
- **Inyección de dependencias** en todas las capas: `fetch`, reloj, timers,
  pool de MariaDB, auth service, logger y providers; las pruebas son rápidas,
  deterministas y no usan red/base de datos reales (salvo integración opt-in).
- **Logger JSON propio** con niveles, contexto y `requestId` para correlación.
- **Idempotencia** con `INSERT ... ON DUPLICATE KEY UPDATE` sobre
  `(store, external_id)`.
- **Interoperabilidad JWT**: mismo `JWT_SECRET`, `JWT_ISSUER` y `JWT_AUDIENCE`
  que `backend-node20` / `rss-game-node`, así un token emitido por cualquiera de
  los servicios del holding es válido aquí.

---

## 3. Arquitectura

```
src/
├── index.js                    # entrypoint: config → DB → migraciones → app → señales
├── app.js                      # composición: auth, providers, repo, servicios, scheduler, HTTP
├── config.js                   # carga/valida entorno (incluye auth/security)
├── logger.js                   # logger JSON + NOOP_LOGGER
├── auth/
│   └── service.js              # login bcrypt + emisión/verificación JWT HS256
├── domain/
│   └── game.js                 # modelo Game, normalización, precios, fechas, tiendas
├── lib/
│   ├── errors.js               # AppError, ConfigError, ValidationError, ProviderError, HttpError, RequestError
│   ├── http-client.js          # fetch con timeout, reintentos y errores tipados
│   ├── concurrency.js          # mapWithConcurrency (providers en paralelo limitado)
│   └── db-errors.js            # clasificación 503 (BD caída) / 504 (query timeout)
├── providers/                  # epic, steam, gog, ubisoft, microsoft, gamerpower, amazon
├── db/
│   ├── schema.js               # DDL de `game.free_games`
│   ├── migrate.js              # ensureDatabase + migrateSchema
│   ├── pool.js                 # pool de MariaDB (fechas como strings UTC)
│   └── games-repository.js     # upsertMany / findGames / countGames
├── services/
│   ├── free-games-service.js   # orquesta providers, normaliza, deduplica, persiste
│   └── games-query-service.js  # listado paginado ordenado por fetched_at DESC
├── scheduler/
│   └── daily-scheduler.js      # próxima ejecución 13:00 + timer diario
├── observability/
│   └── sentry.js               # tracker opcional (no-op sin SENTRY_DSN) + sanitización PII
└── http/
    ├── auth.js                 # Bearer, autenticación y roles
    ├── security.js             # headers, CORS, body JSON, rate limit, request-id, timing
    └── server.js               # /health, /api/auth/*, /api/games, /api/games/refresh
```

```
Dockerfile / .dockerignore     # imagen de producción no-root + healthcheck
docker-compose.yml             # compose DEL PROYECTO para despliegue (servicio app)
docker-compose.dev.yml         # MariaDB local de desarrollo
Jenkinsfile                    # pipeline: tests, cobertura, Sonar, package y deploy
sql/schema.sql                 # DDL de referencia
sonar-project.properties       # análisis SonarQube/SonarCloud + cobertura LCOV
```

### Flujo de datos

```
cron 13:00 ─┐
startup ────┴─► FreeGamesService.refresh()
                 ├─ providers[8].fetchFreeGames()  (concurrencia 4, errores aislados)
                 ├─ normalizeGame()                (valida/recorta)
                 ├─ dedupe por store:externalId
                 └─ GamesRepository.upsertMany() ──► MariaDB `game.free_games`
                                                          │
POST /api/auth/login ──► JWT ──► Authorization: Bearer <token>
                                    │
GET /api/games ──► authenticateRequest ──► GamesQueryService ──► findGames + countGames
                                              ORDER BY fetched_at DESC, id DESC
```

---

## 4. Fuentes de datos por tienda

Cada provider implementa `fetchFreeGames()` y devuelve objetos normalizados.
Si una tienda falla o no tiene ofertas, el resto continúa; el refresco informa
`ok:false` y el error en el resumen.

| Tienda | Fuente | Notas |
|--------|--------|-------|
| Epic Games Store | `store-site-backend-static.ak.epicgames.com/freeGamesPromotions` | Ofertas actuales y futuras |
| Steam | `store.steampowered.com/search/results/...&infinite=1&maxprice=free` | Filas con `data-price-final="0"` |
| GOG | `catalog.gog.com/v1/catalog?...tags=freegame` | Catálogo con etiqueta `freegame` |
| Ubisoft Store | `store.ubi.com/us/free-games/?format=ajax` | HTML server-side + objeto `var product` |
| Microsoft Store | `storeedgefd.dsx.mp.microsoft.com/v9.0/search` | `ProductFamilyName === "Games"` y `Price === 0` |
| PlayStation Store | GamerPower (`platform=ps4,ps5&type=game`) | Sin API oficial de ofertas |
| Nintendo Store | GamerPower (`platform=switch&type=game`) | Sin API oficial de ofertas |
| Amazon Games | Feed Atom de LootScraper (Prime Gaming) | Amazon no expone API pública sin login |

> ⚠️ **Limitaciones de fuentes**
> - PlayStation y Nintendo pueden devolver **0 juegos** si no hay giveaways
>   activos (es lo esperado).
> - Amazon Prime Gaming requiere suscripción Prime para *reclamar*; el servicio
>   lista, no reclama.
> - Los endpoints no oficiales (Ubisoft HTML, Steam search, feeds comunitarios)
>   pueden cambiar. Cada parser está cubierto por pruebas con *fixtures* reales
>   capturados el 2026-12-13 (`npm run fixtures`).

### Verificación end-to-end realizada

- **Smoke de fuentes** (8/8 OK): epic 2 · steam 2 · gog 59 · ubisoft 8 ·
  microsoft 20 · playstation 0 · nintendo 0 · amazon 10.
- **MariaDB real** (LAN `192.168.1.82`, MariaDB 12.3.3): migración OK,
  refresco de arranque guardó **101 juegos**, `GET /api/games?page=1&limit=2`
  devolvió `totalRecords: 101`, el refresco manual mantuvo 101 (idempotencia),
  scheduler próximo a las 13:00 de `America/Santiago`.
- **Paginación (7/7 comprobaciones)**: `?page=1&limit=5` devuelve
  `{ currentPage: 1, perPage: 5, totalRecords: 101, totalPages: 21 }`;
  `page=2` cambia de página sin solaparse; la última página trae 1 registro;
  `page=999` devuelve `data: []` manteniendo `totalPages`; `page=abc&limit=xyz`
  cae a `1/10` como en `backend-node20`.
- **Seguridad JWT (12/12 comprobaciones)**: `/health` público, `/api/games` sin
  token → 401, login incorrecto → 401, login correcto → JWT y `no-store`,
  `/api/auth/me` → `{username, role}`, `/api/games` con JWT → 200, cabeceras de
  seguridad y rate-limit presentes, token con rol `user` → 403 en
  `/api/games/refresh`, refresh con admin → 200, 404, 405 con `Allow`, preflight
  CORS → 204.
- **Sentry**: proyecto `free-games-node` creado en la organización **Jigsaw**
  y DSN configurado localmente (`.env`, no versionado). Error real verificado
  end-to-end: `Error: Sentry test error 1797201725658`, issue
  `FREE-GAMES-NODE-1` (<https://jigsaw-uw.sentry.io/issues/7898066216/>).
  El evento incluye `trace_id` (tracing al 100% en desarrollo) y los tags
  `environment=development`, `release=free-games-node@1.0.0` y
  `service=free-games-node`. Logs y cron check-ins están implementados y
  cubiertos por tests; su primer envío real ocurre en el próximo arranque/ciclo.
- **Docker**: el `Dockerfile` está listo; esta máquina de desarrollo no tiene
  Docker Engine instalado, por lo que el `docker build` no se pudo ejecutar aquí
  (validar en CI/host con Docker).

---

## 5. Base de datos

La aplicación crea automáticamente la base `game` y la tabla `free_games`.
También se incluye `sql/schema.sql` y `npm run migrate`.

```sql
CREATE TABLE IF NOT EXISTS free_games (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  store VARCHAR(32) NOT NULL,
  external_id VARCHAR(191) NOT NULL,
  title VARCHAR(512) NOT NULL,
  description TEXT NULL,
  store_url VARCHAR(1024) NULL,
  image_url VARCHAR(1024) NULL,
  original_price DECIMAL(10,2) NULL,
  sale_price DECIMAL(10,2) NULL,
  currency CHAR(3) NULL,
  starts_at DATETIME NULL,
  ends_at DATETIME NULL,
  fetched_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_free_games_store_external (store, external_id),
  KEY idx_free_games_fetched_at (fetched_at),
  KEY idx_free_games_ends_at (ends_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

- **`UNIQUE (store, external_id)`**: un juego no se duplica entre refrescos.
- **Fechas**: se insertan y leen como UTC; el pool usa `dateStrings: true` para
  que MariaDB devuelva `DATETIME` como texto y la aplicación lo interprete como
  UTC, sin depender de la zona horaria del servidor.
- **`fetched_at`**: instante del último refresco en que fue visto. El listado
  ordena por `fetched_at DESC, id DESC`.
- Las filas que dejan de estar gratis **no se borran** (histórico).

---

## 6. Programación diaria a las 13:00

`DailyScheduler` + `computeNextRunAt`:

1. Busca, minuto a minuto sobre instantes absolutos, el próximo instante cuya
   hora de pared en `SCHEDULE_TIMEZONE` sea `13:00`; así los cambios de horario
   de verano se manejan solos.
2. Programa un `setTimeout` y, al dispararse, ejecuta la tarea y reprograma el
   día siguiente.
3. `RUN_ON_STARTUP=true` ejecuta un refresco inmediato al arrancar.
4. `FreeGamesService.refresh()` comparte la promesa si ya hay un refresco en
   curso (evita solapar el de arranque con el de las 13:00).
5. En el apagado (`SIGINT`/`SIGTERM`) se detiene el scheduler, se espera el
   refresco en curso, se cierra el servidor HTTP y el pool de MariaDB.

---

## 7. API HTTP

Base local: `http://localhost:3003` (según `.env`; por defecto `PORT=3000` si
no se define).

| Método | Ruta | Autenticación | Descripción |
|--------|------|---------------|-------------|
| `GET` | `/health` | Pública | Estado del servicio (no toca la BD) |
| `POST` | `/api/auth/login` | Pública (rate-limited) | Valida usuario/contraseña y emite un JWT |
| `GET` | `/api/auth/me` | JWT | Devuelve `{ username, role }` del token |
| `GET` | `/api/games` | JWT | Juegos guardados, del más reciente al más antiguo. Query: `page` (default 1), `limit` (default 10, max 200), `store` |
| `POST` | `/api/games/refresh` | JWT **rol admin** | Fuerza un refresco inmediato |

### Login

```powershell
$session = Invoke-RestMethod -Method Post `
  -Uri http://localhost:3003/api/auth/login `
  -ContentType 'application/json' `
  -Body '{"username":"admin","password":"tu-contraseña"}'

$session.token   # JWT HS256
$session.expiresAt
```

```json
{
  "token": "eyJhbGciOiJIUzI1NiIs...",
  "tokenType": "Bearer",
  "expiresAt": "2026-12-13T22:06:51.000Z"
}
```

El JWT lleva `sub` (usuario), `role`, `iss`, `aud`, `iat`, `exp`; se firma y
verifica con `HS256`, `issuer` y `audience` configurados. `GET /api/auth/me`
surte efecto con el mismo token. Login y `/me` responden con
`Cache-Control: no-store` y `Pragma: no-cache`.

### Listado protegido

```powershell
$headers = @{ Authorization = "Bearer $($session.token)" }
Invoke-RestMethod -Uri 'http://localhost:3003/api/games?page=1&limit=10&store=epic' -Headers $headers
```

```json
{
  "data": [
    {
      "store": "epic",
      "storeName": "Epic Games Store",
      "externalId": "641526672f1141f68b0c0d2ae293e523",
      "title": "Skull and Bones Deluxe Edition",
      "description": "...",
      "storeUrl": "https://store.epicgames.com/en-US/p/skull-and-bones--deluxe-edition",
      "imageUrl": "https://...",
      "originalPrice": 39.99,
      "salePrice": 0,
      "currency": "USD",
      "startsAt": "2026-12-10T16:00:00.000Z",
      "endsAt": "2026-12-17T16:00:00.000Z",
      "fetchedAt": "2026-12-13T21:06:51.000Z"
    }
  ],
  "pagination": {
    "currentPage": 1,
    "perPage": 10,
    "totalRecords": 101,
    "totalPages": 11
  }
}
```

La paginación usa **el mismo contrato que `backend-node20`**:

- Query string: `?page=<n>&limit=<n>` (por defecto `page=1`, `limit=10`).
- Respuesta: `{ data, pagination: { currentPage, perPage, totalRecords, totalPages } }`.
- Valores no numéricos o menores que 1 caen a los defaults (igual que
  `parsePagination` de `backend-node20`); `limit` se acota a 200.
- `store` sigue siendo un filtro opcional.
- Si el total no estuviera disponible, el contrato soporta
  `totalIsApproximate: true` (implementado en `src/services/pagination.js`,
  aunque el COUNT de este servicio siempre está disponible).

### Refresco (solo admin)

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:3003/api/games/refresh -Headers $headers
```

Respuesta: resumen con `ok`, `startedAt`, `finishedAt`, `durationMs`,
`providers[]`, `found`, `unique`, `invalid`, `saved`, `affectedRows`.

### Contrato de errores

Todas las respuestas de error son JSON con la forma `{ "error": "<mensaje>" }`:

| Status | Cuándo |
|--------|--------|
| `400` | JSON inválido, credenciales incompletas, query params inválidos |
| `401` | Token ausente/inválido/expirado o credenciales incorrectas (`WWW-Authenticate: Bearer`) |
| `403` | Token válido sin el rol requerido |
| `404` | Ruta desconocida |
| `405` | Método no permitido (incluye cabecera `Allow`) |
| `413` | Cuerpo JSON mayor a 10 KB |
| `429` | Rate limit excedido (`RateLimit-*` y `Retry-After`) |
| `500` | Error interno genérico (sin stack trace) |
| `503` | MariaDB no disponible (`Retry-After: 5`) |
| `504` | Consulta a MariaDB agotó su timeout |

---

## 8. Seguridad

Réplica del esquema de `backend-node20`/`rss-game-node`:

- **JWT HS256**: `JWT_SECRET`, `JWT_EXPIRES_IN` (default `1h`),
  `JWT_ISSUER` (default `rss-game-node`), `JWT_AUDIENCE` (default
  `rss-game-node-api`). Se verifica algoritmo, firma, issuer, audience,
  expiración y claims `sub`/`role`. Token inválido → `401` sin filtrar motivo.
- **Usuario de servicio**: `AUTH_USERNAME`, `AUTH_ROLE` y `AUTH_PASSWORD_HASH`
  (bcrypt). El login compara el hash incluso si el usuario no coincide
  (`timingSafeEqual` sobre SHA-256 del username) para no filtrar por tiempos.
- **Fail-closed en producción**: si falta `JWT_SECRET`, mide menos de 32
  caracteres o falta `AUTH_PASSWORD_HASH`, el arranque aborta con `ConfigError`.
  En desarrollo solo se advierte y el login queda deshabilitado.
- **Cabeceras Helmet-like**: CSP, HSTS, `X-Content-Type-Options: nosniff`,
  `X-Frame-Options`, `Referrer-Policy`, `Cross-Origin-*`, etc. Sin
  `X-Powered-By`.
- **CORS**: allowlist (`CORS_ORIGINS` o lista por defecto). En desarrollo se
  aceptan además `http://localhost[:puerto]` y `http://127.0.0.1[:puerto]`.
  Preflight `OPTIONS` → `204`.
- **Body JSON**: máximo 10 KB, solo objetos/arrays (`strict`), JSON inválido
  → `400` y demasiado grande → `413`.
- **Rate limiting** en memoria por proceso/IP:
  - API global: **300 req / 15 min** (`API_RATE_LIMIT_*`).
  - Login: **5 intentos / 15 min** (`AUTH_RATE_LIMIT_*`).
  - Cabeceras `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`,
    `RateLimit-Policy`; al exceder `429` + `Retry-After`.
  - `TRUST_PROXY=true` solo con proxy inverso de confianza (usa
    `X-Forwarded-For`).
- **Trazabilidad**: `X-Request-Id` (acepta uno entrante seguro o genera UUID) y
  `Server-Timing`/`X-Response-Time` en todas las respuestas.
- **Errores de BD**: caída → `503` con `Retry-After`; query timeout → `504`.
  Los detalles se registran con `requestId`; nunca se exponen al cliente.
- **Docker**: usuario no-root `node`, `NODE_ENV=production`, `npm ci --omit=dev`,
  sin secretos horneados (solo variables de entorno) y `HEALTHCHECK` contra
  `/health`.

> Limitaciones: el rate limiting y el usuario de servicio son en memoria de un
> único proceso (para varias réplicas usar Redis), y no se implementa registro
> de usuarios ni login social (solo el usuario de servicio compartido, que es
> lo que usa este agregador).

### Observabilidad con Sentry (opcional)

La integración está en [`src/observability/sentry.js`](src/observability/sentry.js)
y se activa solo si `SENTRY_DSN` tiene valor:

- **Hooks de captura**: errores `500`, `503` y `504` del servidor HTTP (con
  `requestId`, método, ruta y status), fallo del refresco de arranque
  (`source: startup-refresh`), fallo de la tarea programada
  (`source: scheduler`), errores de bootstrap y de apagado.
- **Privacidad**: `sendDefaultPii: false` y `beforeSend` elimina
  `Authorization`, `Cookie`, `Set-Cookie`, `X-Api-Key` y
  `Proxy-Authorization`. El contexto enviado se limita a claves escalares
  conocidas (nunca la request ni el body).
- **Tags**: `service=free-games-node`, `environment`, `release` opcional,
  `request_id`, `http.method`, `http.path`, `http.status_code`, `source`.
- **Logs**: `Sentry.logger` mediante `errorTracker.log(...)` (arranque y
  apagado; atributos escalares y sin PII).
- **Cron monitoring**: check-ins del monitor `free-games-refresh` con el
  crontab derivado de `SCHEDULE_HOUR`/`SCHEDULE_MINUTE`/`SCHEDULE_TIMEZONE`;
  estado `in_progress` al iniciar y `ok`/`error` al terminar.
- **Performance**: `SENTRY_TRACES_SAMPLE_RATE`; local `1.0` para verificar,
  producción `0.1` como punto de partida.
- **Cierre ordenado**: en `SIGINT`/`SIGTERM` se hace `close(2000)` para vaciar
  la cola antes de terminar.
- **Fail-open**: si Sentry falla al inicializar o capturar, se registra un
  warning y la app sigue funcionando.

> Proyecto real: `jigsaw-uw/free-games-node` (Sentry Cloud). El DSN vive en
> `.env` (ignorado por git); en Docker se pasa por variable de entorno.

Variables: `SENTRY_DSN`, `SENTRY_ENABLED`, `SENTRY_ENVIRONMENT`,
`SENTRY_RELEASE`, `SENTRY_TRACES_SAMPLE_RATE`, `SENTRY_DEBUG`.

```bash
# .env local (verificación)
SENTRY_ENVIRONMENT=development
SENTRY_RELEASE=free-games-node@1.0.0
SENTRY_TRACES_SAMPLE_RATE=1

# producción
SENTRY_ENVIRONMENT=production
SENTRY_RELEASE=<sha-o-version>
SENTRY_TRACES_SAMPLE_RATE=0.1
```

En Docker la DSN se pasa como variable de entorno en runtime (nunca se hornea
en la imagen).

---

## 9. Configuración (`.env`)

Copiar `.env.example` a `.env` y ajustar:

| Variable | Default | Descripción |
|----------|---------|-------------|
| `NODE_ENV` | `development` | En `production` aplica validación fail-closed |
| `HOST` / `PORT` | `0.0.0.0` / `3000` | Servidor HTTP |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error`, `silent` |
| `DB_HOST` / `DB_PORT` | `127.0.0.1` / `3306` | MariaDB |
| `DB_USER` / `DB_PASSWORD` | `freegames` / *(vacío)* | Credenciales |
| `DB_NAME` | `game` | Base de datos |
| `DB_CONNECTION_LIMIT` | `5` | Conexiones del pool |
| `DB_CONNECT_TIMEOUT_MS` | `20000` | Timeout TCP+handshake a MariaDB (el driver usa 1000 ms; en redes lentas se corta) |
| `SCHEDULE_ENABLED` | `true` | Activa el cron diario |
| `SCHEDULE_HOUR` / `SCHEDULE_MINUTE` | `13` / `0` | Hora local |
| `SCHEDULE_TIMEZONE` | `America/Santiago` | Zona IANA |
| `RUN_ON_STARTUP` | `true` | Refresco al arrancar |
| `PROVIDERS` | las 8 | Lista separada por comas |
| `HTTP_TIMEOUT_MS` / `HTTP_RETRIES` | `15000` / `2` | Cliente HTTP saliente |
| `JWT_SECRET` | *(vacío)* | Secreto HS256 (**obligatorio en producción**, ≥32 chars) |
| `JWT_EXPIRES_IN` | `1h` | Vida del token |
| `JWT_ISSUER` / `JWT_AUDIENCE` | `rss-game-node` / `rss-game-node-api` | Claims verificados |
| `AUTH_USERNAME` / `AUTH_ROLE` | `admin` / `admin` | Usuario de servicio |
| `AUTH_PASSWORD_HASH` | *(vacío)* | Hash bcrypt (**obligatorio en producción**) |
| `SENTRY_DSN` | *(vacío)* | DSN de Sentry; vacío = observabilidad deshabilitada |
| `SENTRY_ENABLED` | `true` | Permite desactivar Sentry sin borrar la DSN |
| `SENTRY_ENVIRONMENT` | `NODE_ENV` | Entorno reportado a Sentry |
| `SENTRY_RELEASE` | *(vacío)* | Release/version reportada (opcional) |
| `SENTRY_TRACES_SAMPLE_RATE` | `0` | Fracción de transacciones (0–1) |
| `SENTRY_DEBUG` | `false` | Logs internos del SDK |
| `CORS_ORIGINS` | lista por defecto | Orígenes permitidos separados por comas |
| `TRUST_PROXY` | `false` | Confiar en `X-Forwarded-For` |
| `API_RATE_LIMIT_WINDOW_MS` / `API_RATE_LIMIT_MAX` | `900000` / `300` | Rate limit global |
| `AUTH_RATE_LIMIT_WINDOW_MS` / `AUTH_RATE_LIMIT_MAX` | `900000` / `5` | Rate limit de login |
| `EPIC_URL`, `STEAM_URL`, …, `LOOTSCRAPER_AMAZON_URL` | endpoints por defecto | Overrides de pruebas/despliegue |

También se valida el nombre de la base (evita inyección de identificadores),
puertos, horas, booleanos, zona IANA, URLs y límites de rate limiting.

---

## 10. Puesta en marcha

### Desarrollo local

```bash
npm install
cp .env.example .env    # ajustar DB_HOST/credenciales y JWT
npm run migrate
npm run dev             # http://localhost:3003
```

### MariaDB con Docker (solo la BD)

```bash
docker compose -f docker-compose.dev.yml up -d
```

> `docker-compose.yml` es el compose **de despliegue** (servicio `app`);
> `docker-compose.dev.yml` es el de MariaDB local.

### Imagen de la aplicación

```bash
npm run docker:build
npm run docker:run
# equivalente:
docker build -t free-games-node .
docker run --rm -p 3003:3000 --env-file .env free-games-node
```

La imagen:
- usa `node:24`, instala solo dependencias de producción con `npm ci --omit=dev`,
- copia únicamente `src/` y los manifiestos (nunca `.env`, `.git`, tests),
- corre como usuario no-root `node`,
- expone `3000` y valida `/health` con `HEALTHCHECK`,
- recibe secretos por variables de entorno en runtime.

### Smoke test de fuentes (sin base de datos)

```bash
npm run smoke
```

---

## 11. Pruebas y cobertura

### Comandos

```bash
npm test                 # 313 pruebas unitarias
npm run test:watch       # modo watch
npm run test:coverage    # cobertura con umbral 92%
npm run test:coverage:lcov # genera coverage/lcov.info (formato Sonar) y normaliza rutas
npm run fixtures         # recaptura fixtures reales de las 8 fuentes
npm run test:integration # integración real con MariaDB (requiere DB_INTEGRATION=1)
```

### Resultado de cobertura (Node 24, `node:test --experimental-test-coverage`)

```
all files                |  99.59 |  97.37 |  97.78
```

Umbral configurado en `package.json`: **92%** en líneas, ramas y funciones.

### SonarQube / SonarCloud

El archivo [`sonar-project.properties`](sonar-project.properties) define:

- `sonar.projectKey=free-games-node`, `sonar.sources=src`,
  `sonar.tests=tests`, `sonar.test.inclusions=**/*.test.js`.
- Exclusiones de dependencias/reportes/temporales y de `tests/fixtures/**`.
- Cobertura en `coverage/lcov.info` mediante
  `sonar.javascript.lcov.reportPaths`; `src/index.js` queda excluido de la
  métrica (bootstrap verificado con E2E).
- `sonar.scm.provider=git`; el Quality Gate se consulta en el dashboard y no
  bloquea el pipeline (`sonar.qualitygate.wait` no se usa, igual que en
  `backend-node20`). El Compute Engine del Jenkins del holding puede tardar
  varios minutos en procesar el reporte.
- `sonar.javascript.node.timeout=120000`: el bridge gRPC de SonarJS espera 15 s
  por defecto el lease de arranque; en el host del Jenkins se necesita más
  margen (issue conocido de SonarQube Community Build 26.x).

```bash
npm run test:coverage:lcov   # reporter lcov nativo de Node + normalización de rutas
sonar-scanner                # requiere SONAR_HOST_URL/SONAR_TOKEN y sonar-scanner
```

El script `scripts/normalize-lcov.js` convierte `SF:src\app.js` (Windows) a
`SF:src/app.js`, que es lo que espera SonarJS.

**Resultado del análisis (2026-12-13):**

- Servidor: **SonarQube Community Build 26.9.0** en
  `http://192.168.1.82:9000` (LAN; la URL pública
  `http://200.83.105.123:9000` requiere port forwarding del router).
- Proyecto: `free-games-node` →
  <http://192.168.1.82:9000/dashboard?id=free-games-node>.
- **Quality Gate: PASSED.**
- Métricas: **99.2% cobertura**, **0 bugs**, **0 vulnerabilidades**,
  security rating **1.0**, 0% duplicación, 40 code smells, 2 947 ncloc.
- Se ejecutó con `SONAR_HOST_URL`/`SONAR_TOKEN` y el JS/TS analyzer nativo;
  el único par de falsos positivos (CORS HTTP de frontends internos) quedó
  marcado con `NOSONAR` y justificación.

### Integración continua (GitHub Actions)

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) ejecuta tests unitarios,
cobertura ≥92%, LCOV, tests de integración con MariaDB, `npm audit`, build de
la imagen Docker y (con `SONAR_TOKEN`) análisis SonarQube.
[`.github/workflows/codeql.yml`](.github/workflows/codeql.yml) agrega CodeQL y
[`.github/dependabot.yml`](.github/dependabot.yml) actualizaciones semanales.

> Estado: workflows versionados, pero la cuenta de GitHub devuelve
> `startup_failure` en todos los repos privados (también `backend-node20`).
> Hay que revisar billing/límite de Actions en la cuenta o usar un runner
> self-hosted; no es un error del YAML (validado con `actionlint`).

### Pipeline Jenkins

[`Jenkinsfile`](Jenkinsfile) replica el pipeline de `backend-node20` adaptado a
este proyecto. Requiere en el Jenkins de `192.168.1.82`:

- Tool Node.js **`node24`** y tool **`SonarScannerCLI`**.
- Credenciales **`sonar-token`** (token de SonarQube) y **`docker-server-ssh`**
  (usuario `spentpark` + clave privada con acceso al servidor Docker).
- En el servidor, `${DEPLOY_DIR}/.env.production` (modo 600) con
  `DB_*`, `JWT_SECRET`, `AUTH_PASSWORD_HASH`, `SENTRY_DSN`, `NODE_ENV=production`,
  `HOST=0.0.0.0` y `PORT=3000`. Ese archivo **no se sincroniza** desde el
  workspace; el pipeline valida que exista y que tenga las claves críticas.

Etapas:

1. **Clean Install** — `npm ci`.
2. **Build + Test + Coverage + SonarQube** — `npm run test:ci` (umbral 92% +
   `coverage/lcov.info`) y `sonar-scanner` contra `http://192.168.1.82:9000`
   con `sonar.javascript.node.timeout=120000`, `maxspace=768`,
   `debugMemory=true` y reintentos para el bridge de Node en el agente Jenkins.
3. **Version bump** — `1.0.0-${BUILD_NUMBER}` en `package.json`/lock.
4. **Package** — `npm pack`; archiva el `.tgz`.
5. **Check coverage** — muestra los archivos generados.
6. **Deploy** — por SSH: valida servidor, ubica `DEPLOY_DIR`, sincroniza el repo
   en `${DEPLOY_DIR}/free-games-node`, publica el `docker-compose.yml` del
   proyecto en `${DEPLOY_DIR}/docker-compose.yml`, construye la imagen
   `free-games-node` (antes de detener la versión anterior), retira un
   contenedor legado creado con `docker run` si existe, ejecuta
   `docker compose up -d --force-recreate app`, verifica que el contenedor use
   la imagen recién construida y espera `GET /health` en el puerto `3003`.

Parámetros: `DEPLOY_ENABLED`, `DEPLOY_HOST` (`192.168.1.82`), `SSH_CREDENTIALS_ID`,
`DEPLOY_DIR` (por defecto `/home/spentpark/gitDeploy/free-games-node`),
`COMPOSE_FILE`, `COMPOSE_SERVICE` (`app`), `CONTAINER_NAME` (`free-games-node`),
`APP_PORT` (`3003`) y `PROBE_PATH` (`/health`).

> El pipeline se ejecutó completo en Jenkins (build #6, 2026-12-14) con
> resultado **SUCCESS**: tests, cobertura, SonarQube, version bump
> (`1.0.0-6`), package y deploy. El host del Jenkins es lento: el análisis JS
> tardó ~5 min y el Compute Engine de Sonar no se espera desde el pipeline.
> Con `sonar.javascript.node.timeout=120000` el bridge gRPC de SonarJS arrancó
> en el primer intento. El despliegue dejó `free-games-node` corriendo con
> Compose y `/health`, login JWT y `/api/games` (101 juegos) verificados.
> El fix del reporter LCOV (`mkdirSync('coverage')` en `test:coverage:lcov`)
> también quedó validado en el build #6.

### Organización

| Área | Pruebas |
|------|---------|
| `tests/unit/config.test.js` | defaults, auth/security, fail-closed, CORS, rate limits |
| `tests/unit/auth/service.test.js` | login bcrypt, issue/verify JWT, claims, expiración |
| `tests/unit/http/auth.test.js` | Bearer, autenticación, roles |
| `tests/unit/http/security.test.js` | headers, CORS, body JSON, rate limit, request-id, timing |
| `tests/unit/http/server.test.js` | rutas, login/me, 401/403/405/413/429/503/504, CORS, captura Sentry de 5xx |
| `tests/unit/observability/sentry.test.js` | init no-op, captura, logs, check-ins, sanitización de cabeceras, close, fail-open |
| `tests/unit/lib/db-errors.test.js` | clasificación de errores MariaDB |
| `tests/unit/lib/*.test.js` | errores, cliente HTTP, concurrencia |
| `tests/unit/domain/game.test.js` | normalización, precios, fechas, tiendas |
| `tests/unit/providers/*.test.js` | parsers con fixtures reales + factory |
| `tests/unit/db/*.test.js` | DDL, pool, migraciones, repositorio |
| `tests/unit/services/*.test.js` | refresco, aislamiento de errores, dedupe, paginación (`currentPage`/`perPage`/`totalRecords`/`totalPages`) |
| `tests/unit/scheduler/*.test.js` | 13:00, zona horaria, DST, start/stop |
| `tests/unit/app.test.js` | composición, arranque, startup refresh, login, scheduler |
| `tests/integration/mariadb.test.js` | MariaDB real (opcional, se salta por defecto) |

### TDD aplicado

Cada módulo se desarrolló en ciclos **RED → GREEN → REFACTOR**:

1. Primero la prueba (p. ej. `tests/unit/auth/service.test.js`) y ejecución
   para verla fallar (`MODULE_NOT_FOUND`/aserción).
2. Implementación mínima para pasar.
3. Refactor manteniendo la suite verde.
4. Fixtures reales para los parsers de tiendas (`npm run fixtures`).

Decisiones guiadas por TDD relevantes:
- `dedupeGames` conserva la primera aparición (un test con imagen duplicada
  destapó que `new Map()` conservaba la última).
- El parser de Steam repara *mojibake* UTF-8→CP1252 (`â€”` → `—`).
- El pool de MariaDB usa `dateStrings: true`; la prueba de integración destapó
  que el driver reinterpretaba `DATETIME` con la zona local.
- El rate limiter y el CORS se prueban con reloj/allowlist deterministas.

---

## 12. Robustez y operación

- **Descarga controlada**: máximo 4 providers en paralelo (`mapWithConcurrency`).
- **Aislamiento de fallos por provider**: si uno cae, el resto se guarda; el
  resumen indica `ok:false` y el error.
- **Timeout y reintentos** en llamadas salientes.
- **Sin solapamiento** de refrescos (comparte la promesa en curso).
- **Idempotencia** por `(store, external_id)`.
- **Cierre ordenado** con `SIGINT`/`SIGTERM`.
- **Seguridad JWT/rate-limit/CORS** descrita en la sección 8.
- **Logs JSON** con `requestId`; nunca se expone un stack trace por HTTP.

---

## 13. Limitaciones y próximos pasos

- PlayStation/Nintendo dependen de GamerPower (sin API oficial de ofertas).
- Amazon depende del feed comunitario LootScraper.
- Algunas fuentes entregan HTML; sus parsers son el punto más frágil.
- Rate limiting y usuario de servicio en memoria de un proceso; para varias
  réplicas usar Redis y un proveedor de identidad compartido.
- No hay endpoint de registro ni OAuth: solo el usuario de servicio JWT.
- Mejoras: métricas Prometheus, cache de respuestas, backoff exponencial con
  jitter, CI con cobertura, migraciones versionadas, TLS en proxy.
- El histórico de juegos no se purga automáticamente (política de retención a
  definir por `fetched_at`/`ends_at`).

---

## 14. Licencia

MIT.
