# free-games-node — Agregador de juegos gratis

Servicio en **Node.js 24 (LTS)** que obtiene los juegos gratis de ocho tiendas
(Epic Games Store, Steam, GOG, Ubisoft Store, Microsoft Store, PlayStation Store,
Nintendo Store y Amazon Games), los guarda en la base de datos **`game` de
MariaDB** y los expone ordenados del más reciente al más antiguo.

El proyecto se desarrolló con **TDD** (pruebas primero), sin frameworks de test
externos: usa el runner nativo `node:test`, `fetch` nativo y solo una dependencia
de runtime, el driver oficial de MariaDB.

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
| 4 | Pruebas unitarias con cobertura de 92% | 223 pruebas unitarias; **99.51% líneas, 97.47% ramas, 96.53% funciones** |

---

## 2. Stack y decisiones técnicas

- **Node.js 24.20.0** (LTS) con ESM (`"type": "module"`), `fetch` nativo,
  `AbortController`, `Intl.DateTimeFormat`, `node:test`, `node:assert/strict`,
  `node:http`.
- **MariaDB 11.x** mediante el driver oficial `mariadb` (única dependencia de
  runtime).
- **Sin Express/Fastify**: el servidor HTTP usa `node:http` con un router
  mínimo y testeable. Menos dependencias, más superficie cubierta por pruebas.
- **Inyección de dependencias** en todas las capas: `fetch`, reloj, timers,
  pool de MariaDB, logger y providers se inyectan; así las pruebas son rápidas,
  deterministas y sin red/base de datos reales.
- **Logger JSON propio** (una línea por evento) con niveles y contexto.
- **Cálculo de la próxima ejecución diaria** por hora de pared en la zona
  configurada, robusto ante cambios de horario de verano (DST).
- **Idempotencia**: el refresco hace `INSERT ... ON DUPLICATE KEY UPDATE`
  sobre la clave única `(store, external_id)`.

---

## 3. Arquitectura

```
src/
├── index.js                    # entrypoint: config → DB → migraciones → app → señales
├── app.js                      # composición: providers, repo, servicios, scheduler, HTTP
├── config.js                   # carga/valida variables de entorno
├── logger.js                   # logger JSON + NOOP_LOGGER
├── domain/
│   └── game.js                 # modelo Game, normalización, precios, fechas, tiendas
├── lib/
│   ├── errors.js               # AppError, ConfigError, ValidationError, ProviderError, HttpError
│   ├── http-client.js          # fetch con timeout, reintentos y errores tipados
│   └── concurrency.js          # mapWithConcurrency (utilidad testeada)
├── providers/
│   ├── index.js                # factory de providers según config.providers
│   ├── utils.js                # dedupe, entidades HTML, mojibake, precios
│   ├── atom.js                 # parser mínimo de feeds Atom
│   ├── epic.js                 # API oficial freeGamesPromotions
│   ├── steam.js                # búsqueda JSON de Steam (100% off)
│   ├── gog.js                  # catálogo GOG con tag "freegame"
│   ├── ubisoft.js              # página Free Offers de Ubisoft Store (SSR ajax)
│   ├── microsoft.js            # API de búsqueda de la Microsoft Store
│   ├── gamerpower.js           # PlayStation y Nintendo vía API GamerPower
│   └── amazon.js               # feed Atom de Prime Gaming (LootScraper)
├── db/
│   ├── schema.js               # DDL de `game.free_games`
│   ├── migrate.js              # ensureDatabase + migrateSchema
│   ├── pool.js                 # pool de MariaDB
│   └── games-repository.js     # upsertMany / findGames / countGames
├── services/
│   ├── free-games-service.js   # orquesta providers, normaliza, deduplica, persiste
│   └── games-query-service.js  # listado paginado ordenado por fetched_at DESC
├── scheduler/
│   └── daily-scheduler.js      # próxima ejecución 13:00 + timer diario
└── http/
    └── server.js               # /health, /api/games, /api/games/refresh
```

### Flujo de datos

```
cron 13:00 ─┐
startup ────┴─► FreeGamesService.refresh()
                 ├─ providers[8].fetchFreeGames()  (errores aislados)
                 ├─ normalizeGame()                (valida/recorta)
                 ├─ dedupe por store:externalId
                 └─ GamesRepository.upsertMany() ──► MariaDB `game.free_games`
                                                          │
GET /api/games ──► GamesQueryService ──► findGames + countGames
                                          ORDER BY fetched_at DESC, id DESC
```

---

## 4. Fuentes de datos por tienda

Cada provider implementa `fetchFreeGames()` y devuelve objetos normalizados.
Si una tienda falla o no tiene ofertas, el resto continúa (el error se registra
en el resumen y en el log).

| Tienda | Fuente | Tipo de dato | Notas |
|--------|--------|--------------|-------|
| Epic Games Store | `store-site-backend-static.ak.epicgames.com/freeGamesPromotions` | JSON oficial | Incluye ofertas actuales y futuras; precio 0 |
| Steam | `store.steampowered.com/search/results/...&infinite=1&maxprice=free` | JSON con HTML | Filtra filas con `data-price-final="0"` (100% de descuento) |
| GOG | `catalog.gog.com/v1/catalog?...tags=freegame` | JSON oficial | Juegos del catálogo con etiqueta `freegame` (gratis permanente) |
| Ubisoft Store | `store.ubi.com/us/free-games/?format=ajax` | HTML server-side | Extrae los tiles y el objeto `var product = {...}` embebido |
| Microsoft Store | `storeedgefd.dsx.mp.microsoft.com/v9.0/search` | JSON de storefront | Filtra `ProductFamilyName === "Games"` y `Price === 0` |
| PlayStation Store | API pública de GamerPower (`platform=ps4,ps5&type=game`) | JSON | PlayStation no publica API de ofertas; GamerPower lista giveaways |
| Nintendo Store | API pública de GamerPower (`platform=switch&type=game`) | JSON | Ídem para Switch |
| Amazon Games | Feed Atom de LootScraper (`lootscraper_amazon_game.xml`) | Atom/XML | Amazon no expone API pública sin login; el feed comunitario MIT lista los juegos Prime Gaming |

> ⚠️ **Limitaciones honestas**
> - PlayStation y Nintendo pueden devolver **0 juegos** si no hay giveaways
>   activos en ese momento (es lo esperado; no se inventan datos).
> - Amazon Prime Gaming requiere una suscripción Prime para *reclamar*; el
>   servicio lista los juegos, no los reclama.
> - GOG y Ubisoft publican mayormente juegos free-to-play/permanentes; Steam y
>   Epic listan promociones 100% de descuento.
> - Los endpoints no oficiales (Ubisoft HTML, Steam search, feeds comunitarios)
>   pueden cambiar sin aviso. Cada parser está cubierto por pruebas con
>   *fixtures* reales capturados el 2026-12-13 y puede actualizarse de forma
>   aislada (`npm run fixtures`).
> - Los datos de Microsoft/Ubisoft/Amazon corresponden a su catálogo gratuito al
>   momento del refresco; no todas son “giveaways” temporales.

Smoke test real ejecutado el 2026-12-13 (8/8 providers OK):

```
epic 2 · steam 2 · gog 59 · ubisoft 8 · microsoft 20 · playstation 0 · nintendo 0 · amazon 10
```

### Verificación end-to-end realizada

Con un MariaDB 11.4.5 real (instancia portable, puerto 3307) y la aplicación
completa:

1. `npm run migrate` creó `game.free_games` correctamente.
2. `npm start` programó la próxima ejecución en `2026-12-14T16:00:00.000Z`
   (= 13:00 en `America/Santiago`) y ejecutó el refresco de arranque.
3. El refresco de arranque guardó **101 juegos** en MariaDB
   (amazon 10, epic 2, gog 59, microsoft 20, steam 2, ubisoft 8;
   PlayStation y Nintendo sin giveaways activos ese día).
4. `GET /api/games?limit=5` devolvió `total: 101` y el orden esperado;
   `GET /api/games?store=gog` devolvió `total: 59`; `?limit=abc` devolvió `400`.
5. `POST /api/games/refresh` volvió a guardar 101 juegos y el total siguió
   siendo **101** (idempotencia por `(store, external_id)`).
6. Las 3 pruebas de integración (`npm run test:integration` con
   `DB_INTEGRATION=1`) pasaron contra MariaDB real.

---

## 5. Base de datos

La aplicación crea automáticamente la base `game` (si no existe) y la tabla
`free_games`. También se incluye `sql/schema.sql` como referencia y
`npm run migrate` para ejecutarlo manualmente.

```sql
CREATE DATABASE IF NOT EXISTS `game`
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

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
- **Fechas**: se insertan y leen como UTC. El pool usa `dateStrings: true` para
  que MariaDB devuelva `DATETIME` como texto y la aplicación lo interprete como
  UTC, sin depender de la zona horaria del servidor de base de datos.
- **`fetched_at`**: instante del último refresco en que fue visto (se actualiza
  en cada upsert). El listado ordena por `fetched_at DESC, id DESC`.
- **`starts_at` / `ends_at`**: ventana de la oferta cuando la fuente la provee.
- **`original_price` / `sale_price` / `currency`**: precios normalizados (los
  gratis quedan en `0`).
- **`description`, `store_url`, `image_url`**: datos de presentación.
- Las filas que dejan de estar gratis **no se borran** (histórico de lo
  detectado); si se desea, se puede filtrar por `ends_at` o por tienda.

---

## 6. Programación diaria a las 13:00

`DailyScheduler` + `computeNextRunAt`:

1. Busca, minuto a minuto sobre instantes absolutos, el próximo instante cuya
   hora de pared en `SCHEDULE_TIMEZONE` sea `13:00`. Al leer la hora con
   `Intl.DateTimeFormat` los cambios de horario de verano se manejan solos.
2. Programa un `setTimeout` para ese instante y, al dispararse, ejecuta la tarea
   y vuelve a programar el día siguiente.
3. `RUN_ON_STARTUP=true` ejecuta un refresco inmediato al arrancar.
4. `FreeGamesService.refresh()` comparte la promesa si ya hay un refresco en
   curso (evita solapar el de arranque con el de las 13:00).
5. Durante el apagado (`SIGINT`/`SIGTERM`) se detiene el scheduler, se espera el
   refresco en curso, se cierra el servidor HTTP y el pool de MariaDB.

Variables: `SCHEDULE_ENABLED`, `SCHEDULE_HOUR`, `SCHEDULE_MINUTE`,
`SCHEDULE_TIMEZONE`, `RUN_ON_STARTUP`.

---

## 7. API HTTP

Base local: `http://localhost:3000`

| Método | Ruta | Descripción |
|--------|------|-------------|
| `GET` | `/health` | Estado del servicio |
| `GET` | `/api/games` | Juegos guardados, ordenados del más reciente al más antiguo. Query: `limit` (1–200, default 50), `offset` (≥0), `store` (epic, steam, gog, ubisoft, microsoft, playstation, nintendo, amazon) |
| `POST` | `/api/games/refresh` | Fuerza un refresco inmediato. Si `REFRESH_TOKEN` está definido exige `Authorization: Bearer <token>` |

Ejemplos:

```powershell
# Listado (más reciente primero)
Invoke-RestMethod http://localhost:3000/api/games?limit=10&store=epic

# Refresco manual (sin token configurado)
Invoke-RestMethod -Method Post http://localhost:3000/api/games/refresh

# Refresco con token
Invoke-RestMethod -Method Post `
  -Headers @{ Authorization = 'Bearer mi-token' } `
  http://localhost:3000/api/games/refresh
```

Respuesta de `GET /api/games`:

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
      "fetchedAt": "2026-12-13T16:00:00.000Z"
    }
  ],
  "pagination": { "total": 1, "limit": 10, "offset": 0, "hasMore": false }
}
```

Respuesta de `POST /api/games/refresh`:

```json
{
  "ok": true,
  "startedAt": "2026-12-13T16:00:00.000Z",
  "finishedAt": "2026-12-13T16:00:04.120Z",
  "durationMs": 4120,
  "providers": [
    { "provider": "epic", "ok": true, "found": 2 },
    { "provider": "playstation", "ok": true, "found": 0 }
  ],
  "found": 101,
  "unique": 101,
  "invalid": 0,
  "saved": 101,
  "affectedRows": 101
}
```

Errores: `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `404 NOT_FOUND`,
`405 METHOD_NOT_ALLOWED`, `500 INTERNAL_ERROR` (sin filtrar detalles internos).

---

## 8. Configuración (`.env`)

Copiar `.env.example` a `.env` y ajustar:

| Variable | Default | Descripción |
|----------|---------|-------------|
| `NODE_ENV` | `development` | Entorno |
| `HOST` / `PORT` | `0.0.0.0` / `3000` | Servidor HTTP |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error`, `silent` |
| `DB_HOST` | `127.0.0.1` | Host de MariaDB |
| `DB_PORT` | `3306` | Puerto |
| `DB_USER` / `DB_PASSWORD` | `freegames` / *(vacío)* | Credenciales |
| `DB_NAME` | `game` | Base de datos (se crea si no existe) |
| `DB_CONNECTION_LIMIT` | `5` | Conexiones del pool |
| `SCHEDULE_ENABLED` | `true` | Activa el cron diario |
| `SCHEDULE_HOUR` / `SCHEDULE_MINUTE` | `13` / `0` | Hora local de ejecución |
| `SCHEDULE_TIMEZONE` | `America/Santiago` | Zona IANA |
| `RUN_ON_STARTUP` | `true` | Refresco al arrancar |
| `PROVIDERS` | las 8 | Lista separada por comas |
| `HTTP_TIMEOUT_MS` / `HTTP_RETRIES` | `15000` / `2` | Cliente HTTP saliente |
| `REFRESH_TOKEN` | *(vacío)* | Protege `POST /api/games/refresh` |
| `EPIC_URL`, `STEAM_URL`, `GOG_URL`, `UBISOFT_URL`, `MICROSOFT_URL`, `GAMERPOWER_URL`, `LOOTSCRAPER_AMAZON_URL` | endpoints por defecto | Overrides para pruebas/despliegues |

La configuración se valida al arrancar: puertos, horas, booleanos, zona IANA,
URLs, lista de providers y nombre de base de datos (evita inyección de
identificadores). Un valor inválido aborta el arranque con `ConfigError`.

---

## 9. Puesta en marcha

### Opción A: MariaDB con Docker

```bash
docker compose up -d
cp .env.example .env
npm install
npm start
```

### Opción B: MariaDB ya instalado

```sql
CREATE USER IF NOT EXISTS 'freegames'@'%' IDENTIFIED BY 'freegames';
GRANT ALL PRIVILEGES ON `game`.* TO 'freegames'@'%';
FLUSH PRIVILEGES;
```

```bash
npm install
cp .env.example .env
npm run migrate
npm start
```

El arranque:

1. valida la configuración,
2. crea la base `game` y la tabla `free_games`,
3. levanta `http://localhost:3000`,
4. programa el próximo refresco a las 13:00,
5. ejecuta un refresco inmediato (`RUN_ON_STARTUP=true`).

### Smoke test de fuentes (sin base de datos)

```bash
npm run smoke
```

---

## 10. Pruebas y cobertura

### Comandos

```bash
npm test                 # 223 pruebas unitarias
npm run test:watch       # modo watch
npm run test:coverage    # cobertura con umbral 92% (líneas, ramas y funciones)
npm run fixtures         # recaptura fixtures reales de las 8 fuentes
npm run test:integration # integración real con MariaDB (requiere DB_INTEGRATION=1)
```

### Resultado de cobertura (Node 24, `node:test --experimental-test-coverage`)

```
all files                |  99.51 |  97.47 |  96.53
```

Umbral configurado en `package.json`: **92%** en líneas, ramas y funciones.

### Organización

| Área | Pruebas |
|------|---------|
| `tests/unit/config.test.js` | defaults, overrides, validaciones, timezone, URLs |
| `tests/unit/logger.test.js` | JSON, niveles, contexto, errores, NOOP |
| `tests/unit/domain/game.test.js` | normalización, precios, fechas, tiendas |
| `tests/unit/lib/*.test.js` | errores, cliente HTTP (timeout/reintentos), concurrencia |
| `tests/unit/providers/*.test.js` | parsers con fixtures reales + providers + factory |
| `tests/unit/db/*.test.js` | DDL, pool, migraciones, repositorio (SQL y mapeo) |
| `tests/unit/services/*.test.js` | refresco, aislamiento de errores, dedupe, paginación |
| `tests/unit/scheduler/*.test.js` | 13:00, zona horaria, DST, start/stop, errores |
| `tests/unit/http/server.test.js` | rutas, auth, 400/404/405/500, serialización |
| `tests/unit/app.test.js` | composición, arranque, startup refresh, scheduler, stop |
| `tests/integration/mariadb.test.js` | MariaDB real (opcional, se salta por defecto) |

### TDD aplicado

Cada módulo se desarrolló en ciclos **RED → GREEN → REFACTOR**:

1. Se escribía primero la prueba (p. ej. `tests/unit/lib/http-client.test.js`)
   y se ejecutaba para verla fallar (`MODULE_NOT_FOUND` o aserción fallida).
2. Se implementaba el mínimo código para pasar.
3. Se refactorizaba manteniendo la suite verde.
4. Los *fixtures* de los providers se capturaron de respuestas reales
   (`npm run fixtures`) para que los tests de parsing reflejen el formato
   verdadero de cada tienda.

Ejemplos de decisiones guiadas por TDD:

- `normalizeGame` mantiene el mismo objeto `Date` de `now` (prueba de
  referencia) para no romper la coherencia del lote.
- `dedupeGames` conserva la **primera** aparición (la prueba con imágenes
  duplicadas destapó que `new Map()` conservaba la última).
- El parser de Steam arregla *mojibake* UTF-8→CP1252 porque el fixture real trae
  `â€”` en los títulos.
- El cliente HTTP reintenta 5xx/429 y errores de red, pero no 4xx.

---

## 11. Robustez y operación

- **Descarga controlada**: los providers se consultan con un m�ximo de 4 en paralelo (mapWithConcurrency).
- **Aislamiento de fallos por provider**: si Epic cae, Steam/GOG/etc. se
  guardan igualmente; el resumen indica `ok:false` y el error.
- **Timeout y reintentos** en todas las llamadas salientes
  (`HTTP_TIMEOUT_MS`, `HTTP_RETRIES`, backoff lineal).
- **Sin solapamiento** de refrescos (comparte la promesa en curso).
- **Idempotencia** en base de datos por `(store, external_id)`.
- **Cierre ordenado** con `SIGINT`/`SIGTERM`: scheduler → refresco → HTTP →
  pool.
- **Secretos**: `REFRESH_TOKEN` opcional para el endpoint de refresco.
- **Logs JSON** listos para agregadores; nunca se exponen stack traces al
  cliente HTTP.

---

## 12. Limitaciones y próximos pasos

- PlayStation/Nintendo dependen de GamerPower (no hay API oficial pública de
  ofertas). Si GamerPower cambia, se actualiza un único módulo.
- Amazon depende del feed comunitario LootScraper; alternativamente se puede
  sustituir por un scraper autenticado con cookies de Prime (fuera de alcance).
- Algunas fuentes entregan HTML; sus parsers están aislados y testeados con
  fixtures, pero son el punto más frágil ante rediseños.
- Mejoras sugeridas: métricas Prometheus, cache de respuestas, reintentos con
  backoff exponencial + jitter, CI con `npm run test:coverage`, despliegue con
  migraciones versionadas, autenticación de lectura si se expone públicamente.
- El histórico de juegos no se purga automáticamente; se puede añadir una tarea
  de limpieza por `fetched_at`/`ends_at` según política de retención.

---

## 13. Licencia

MIT.
