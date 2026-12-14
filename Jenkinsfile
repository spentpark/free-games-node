pipeline {
    agent any

    tools {
        nodejs 'node24'
    }

    options {
        disableConcurrentBuilds()
    }

    parameters {
        booleanParam(name: 'DEPLOY_ENABLED', defaultValue: true,
            description: 'Activa o desactiva el despliegue en el servidor Docker de 192.168.1.82.')
        string(name: 'DEPLOY_HOST', defaultValue: '192.168.1.82',
            description: 'IP o host del servidor Docker donde se despliega la aplicación.')
        string(name: 'SSH_CREDENTIALS_ID', defaultValue: 'docker-server-ssh',
            description: 'Credencial Jenkins "SSH Username with private key" con acceso al servidor Docker.')
        string(name: 'DEPLOY_DIR', defaultValue: '/home/spentpark/gitDeploy/free-games-node',
            description: 'Carpeta del servidor donde se despliega (ej: /home/spentpark/gitDeploy/free-games-node). Vacío = se detecta automáticamente desde las labels del contenedor; solo se usa para localizar la carpeta, nunca su compose.')
        string(name: 'COMPOSE_FILE', defaultValue: 'docker-compose.yml',
            description: 'Nombre con el que se publica en el servidor el docker-compose.yml DEL PROYECTO (fuente de verdad del despliegue). No se lee el compose de la máquina.')
        string(name: 'COMPOSE_SERVICE', defaultValue: 'app',
            description: 'Nombre del servicio en el docker-compose.yml del proyecto (servicio app = free-games-node).')
        string(name: 'CONTAINER_NAME', defaultValue: 'free-games-node',
            description: 'Nombre del contenedor que se detiene/levanta.')
        string(name: 'APP_PORT', defaultValue: '3003',
            description: 'Puerto publicado por el contenedor, usado para verificar que la aplicación arrancó.')
        string(name: 'PROBE_PATH', defaultValue: '/health',
            description: 'Ruta HTTP de verificación (se exige respuesta 2xx).')
    }

    environment {
        SONAR_HOST_URL = "http://192.168.1.82:9000"
        SONAR_TOKEN    = credentials('sonar-token')

        APP_VERSION   = ""
        ARTIFACT_FILE = ""
    }

    stages {

        stage('Clean Install') {
            steps {
                sh '''
            if [ -f /usr/bin/apt-get ]; then
                sudo apt-get update && sudo apt-get install -y libatomic1
            elif [ -f /sbin/apk ]; then
                apk add libatomic
            fi

            echo "Node version:"
            node -v
            npm -v
            npm ci
        '''
            }
        }

        stage('Build + Test + Coverage + SonarQube') {
            steps {
                script {
                    def scannerHome = tool(
                        name: 'SonarScannerCLI',
                        type: 'hudson.plugins.sonar.SonarRunnerInstallation'
                    )

                    withEnv(["SONAR_SCANNER_HOME=${scannerHome}"]) {
                        sh '''
                            set -eu

                            echo "===== Node.js ====="
                            node -v
                            npm -v

                            NODE_EXEC="$(command -v node)"
                            echo "Node executable: $NODE_EXEC"
                            node -p "process.execPath"

                            echo "===== System resources ====="
                            free -h || true
                            df -h . || true

                            echo "===== Running tests with coverage (umbral 92% + LCOV) ====="
                            npm run test:ci
                            export SONAR_SCANNER_OPTS="-Xmx512m"

                            echo "===== SonarScanner CLI ====="
                            "$SONAR_SCANNER_HOME/bin/sonar-scanner" --version

                            # El servidor de CI tiene poca RAM y un disco HDD lento:
                            # el primer arranque en frío del binario de Node puede tardar
                            # y el bridge de Sonar aborta con "Failed to determine the
                            # version of Node.js". Se precalienta el binario y se reintenta
                            # el análisis para que un timeout transitorio no tumbe el pipeline.
                            echo "===== Pre-calentando Node para el bridge de Sonar ====="
                            cat "$NODE_EXEC" >/dev/null 2>&1 || true
                            "$NODE_EXEC" -v || true

                            echo "===== SonarQube analysis ====="
                            # sonar-project.properties define projectKey, sources, tests,
                            # exclusions y cobertura (coverage/lcov.info). Aquí solo se
                            # pasan host/token y límites de memoria para el agente Jenkins.
                            SCAN_ATTEMPT=1
                            while true; do
                                if "$SONAR_SCANNER_HOME/bin/sonar-scanner" -X \
                                    -Dsonar.host.url="$SONAR_HOST_URL" \
                                    -Dsonar.token="$SONAR_TOKEN" \
                                    -Dsonar.nodejs.executable="$NODE_EXEC" \
                                    -Dsonar.javascript.node.maxspace=768 \
                                    -Dsonar.javascript.node.timeout=120000 \
                                    -Dsonar.scanner.skipSystemTruststore=true \
                                    -Dsonar.javascript.node.debugMemory=true; then
                                    echo "SonarQube analysis OK (intento ${SCAN_ATTEMPT})."
                                    break
                                fi
                                if [ "${SCAN_ATTEMPT}" -ge 3 ]; then
                                    echo "ERROR: el análisis de SonarQube falló tras ${SCAN_ATTEMPT} intentos." >&2
                                    exit 1
                                fi
                                SCAN_ATTEMPT=$((SCAN_ATTEMPT + 1))
                                echo "WARN: el análisis de SonarQube falló; reintentando (${SCAN_ATTEMPT}/3)..." >&2
                                sleep 10
                            done
                        '''
                    }
                }
            }
        }

        /**
         * IMPORTANTE: version bump ANTES de package/deploy para que la imagen
         * Docker y el artefacto lleven la versión del build.
         */
        stage('Version bump') {
            steps {
                script {
                    sh '''
                        BASE_VERSION=$(node -p "require('./package.json').version")
                        NEW_VERSION=${BASE_VERSION}-${BUILD_NUMBER}

                        echo "New version: $NEW_VERSION"

                        npm version $NEW_VERSION --no-git-tag-version
                    '''

                    env.APP_VERSION = sh(
                        script: "node -p \"require('./package.json').version\"",
                        returnStdout: true
                    ).trim()
                }
            }
        }

        stage('Package') {
            steps {
                script {
                    sh '''
                        echo "Packaging application..."
                        rm -f *.tgz
                        npm pack

                        echo "Generated package:"
                        ls -lh *.tgz
                    '''

                    env.ARTIFACT_FILE = sh(
                        script: "ls *.tgz | head -n 1",
                        returnStdout: true
                    ).trim()

                    echo "Application version: ${env.APP_VERSION}"
                    echo "Artifact file: ${env.ARTIFACT_FILE}"

                    archiveArtifacts artifacts: '*.tgz', fingerprint: true, allowEmptyArchive: true
                }
            }
        }

        stage('Check coverage') {
            steps {
                sh '''
                    echo "Coverage files:"
                    ls -lh coverage/ || true
                '''
            }
        }

        stage('Deploy free-games-node en servidor Docker (192.168.1.82)') {
            when {
                expression { return params.DEPLOY_ENABLED == null || params.DEPLOY_ENABLED }
            }
            steps {
                withCredentials([sshUserPrivateKey(
                        credentialsId: params.SSH_CREDENTIALS_ID ?: 'docker-server-ssh',
                        keyFileVariable: 'SSH_KEY_FILE',
                        usernameVariable: 'SSH_USERNAME')]) {
                    withEnv([
                        "DEPLOY_HOST=${params.DEPLOY_HOST ?: '192.168.1.82'}",
                        "DEPLOY_DIR=${params.DEPLOY_DIR ?: ''}",
                        "COMPOSE_FILE=${params.COMPOSE_FILE ?: 'docker-compose.yml'}",
                        "COMPOSE_SERVICE=${params.COMPOSE_SERVICE ?: 'app'}",
                        "CONTAINER_NAME=${params.CONTAINER_NAME ?: 'free-games-node'}",
                        "APP_PORT=${params.APP_PORT ?: '3003'}",
                        "PROBE_PATH=${params.PROBE_PATH ?: '/health'}"
                    ]) {
                        sh '''set -eu

# ---------------------------------------------------------------------------
# Despliegue de free-games-node por SSH en el servidor Docker remoto.
#
# La FUENTE DE VERDAD del compose es el docker-compose.yml DEL PROYECTO: el
# pipeline lo publica en DEPLOY_DIR y despliega con él. El docker-compose.yml
# que exista en la máquina NO se lee ni se usa para desplegar.
#
#  1. Comprueba SSH, Docker y Docker Compose en el servidor.
#  2. Localiza DEPLOY_DIR (parámetro o labels del contenedor) y valida que
#     exista .env.production con las claves críticas (nunca se sincroniza
#     desde el workspace: los secretos viven solo en el servidor).
#  3. Sincroniza el código en ${DEPLOY_DIR}/free-games-node y publica el
#     docker-compose.yml del proyecto como ${DEPLOY_DIR}/${COMPOSE_FILE}.
#  4. Construye la imagen en el servidor (ANTES de detener nada: si la
#     compilación falla, la versión anterior sigue corriendo).
#  5. Si el contenedor está corriendo lo detiene y levanta la nueva imagen;
#     si está abajo lo levanta desde cero. Verifica imagen y health check.
# ---------------------------------------------------------------------------

: "${DEPLOY_HOST:?DEPLOY_HOST no definido}"
: "${SSH_KEY_FILE:?SSH_KEY_FILE no definido}"
: "${SSH_USERNAME:?SSH_USERNAME no definido}"
: "${COMPOSE_SERVICE:?COMPOSE_SERVICE no definido}"
: "${CONTAINER_NAME:?CONTAINER_NAME no definido}"
: "${APP_PORT:?APP_PORT no definido}"
: "${PROBE_PATH:?PROBE_PATH no definido}"
: "${DEPLOY_DIR:=}"
: "${COMPOSE_FILE:=docker-compose.yml}"

# Compose del repositorio: única fuente de verdad del despliegue.
PROJECT_COMPOSE="docker-compose.yml"

WORKSPACE="${WORKSPACE:-$(pwd)}"
REMOTE_REPO_NAME="free-games-node"

SSH_OPTS="-i ${SSH_KEY_FILE} -o BatchMode=yes -o IdentitiesOnly=yes -o PreferredAuthentications=publickey -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=20 -o ServerAliveInterval=30 -o ServerAliveCountMax=4"
SSH_TARGET="${SSH_USERNAME}@${DEPLOY_HOST}"

echo "================================================================"
echo " 1/5 Verificando servidor ${SSH_TARGET}"
echo "================================================================"

ssh ${SSH_OPTS} "${SSH_TARGET}" "sh -s" <<'REMOTE_SSH'
set -eu
echo "  - Servidor: $(hostname)"
docker --version
if docker compose version >/dev/null 2>&1; then
    echo "  - Docker Compose v2 disponible (comando: docker compose)"
else
    docker-compose --version
    echo "  - Docker Compose v1 disponible (comando: docker-compose)"
fi
REMOTE_SSH

echo "================================================================"
echo " 2/5 Localizando DEPLOY_DIR en el servidor"
echo "================================================================"

# Las labels de Docker se usan solo para localizar la CARPETA del despliegue
# (DEPLOY_DIR). El compose de la máquina NO se lee ni se reutiliza: el
# pipeline despliega siempre con el docker-compose.yml del proyecto.
CONFIG_FILES="$(ssh ${SSH_OPTS} "${SSH_TARGET}" "sh -s -- ${CONTAINER_NAME}" <<'REMOTE_LABELS'
docker inspect -f '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$1" 2>/dev/null || true
REMOTE_LABELS
)"

COMPOSE_WORKDIR="$(ssh ${SSH_OPTS} "${SSH_TARGET}" "sh -s -- ${CONTAINER_NAME}" <<'REMOTE_WORKDIR'
docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$1" 2>/dev/null || true
REMOTE_WORKDIR
)"

case "${CONFIG_FILES}" in
    "<no value>"|"null"|"") CONFIG_FILES="" ;;
esac
case "${COMPOSE_WORKDIR}" in
    "<no value>"|"null"|"") COMPOSE_WORKDIR="" ;;
esac

if [ -n "${DEPLOY_DIR}" ]; then
    echo "  - DEPLOY_DIR indicado por parámetro: ${DEPLOY_DIR}"
elif [ -n "${CONFIG_FILES}" ]; then
    FIRST_COMPOSE="$(echo "${CONFIG_FILES}" | cut -d, -f1)"
    DEPLOY_DIR="$(dirname "${FIRST_COMPOSE}")"
    echo "  - DEPLOY_DIR detectado desde labels Docker: ${DEPLOY_DIR}"
elif [ -n "${COMPOSE_WORKDIR}" ]; then
    DEPLOY_DIR="${COMPOSE_WORKDIR}"
    echo "  - DEPLOY_DIR detectado desde working_dir Docker: ${DEPLOY_DIR}"
else
    echo "ERROR: no se pudo detectar la carpeta de despliegue en el servidor." >&2
    echo "       El contenedor ${CONTAINER_NAME} no existe o no fue creado con docker compose." >&2
    echo "       Relanza el job indicando el parámetro DEPLOY_DIR (ej: /home/spentpark/gitDeploy/free-games-node)." >&2
    exit 1
fi

# COMPOSE_FILE ya no se detecta desde la máquina: es el nombre con el que se
# publica el compose del proyecto en DEPLOY_DIR.
case "${COMPOSE_FILE}" in
    */*) echo "ERROR: COMPOSE_FILE debe ser un nombre de archivo, no una ruta: ${COMPOSE_FILE}" >&2; exit 1 ;;
esac

if [ ! -f "${WORKSPACE}/${PROJECT_COMPOSE}" ]; then
    echo "ERROR: el proyecto no contiene ${PROJECT_COMPOSE}: no hay compose que desplegar." >&2
    echo "       El pipeline ya no usa el docker-compose de la máquina." >&2
    exit 1
fi
PROJECT_COMPOSE_HASH="$(sha256sum "${WORKSPACE}/${PROJECT_COMPOSE}" | cut -d' ' -f1)"
echo "  - Compose del proyecto: ${PROJECT_COMPOSE} (sha256 ${PROJECT_COMPOSE_HASH})"

# Validaciones de seguridad: DEPLOY_DIR se usa para borrar/crear el contexto
# de build, así que nunca debe quedar vacío, ser "/" ni contener "..".
case "${DEPLOY_DIR}" in
    "/") echo "ERROR: DEPLOY_DIR no puede ser /" >&2; exit 1 ;;
    *..*) echo "ERROR: DEPLOY_DIR no puede contener '..': ${DEPLOY_DIR}" >&2; exit 1 ;;
    *[!A-Za-z0-9._/-]*) echo "ERROR: DEPLOY_DIR tiene caracteres no permitidos: ${DEPLOY_DIR}" >&2; exit 1 ;;
    /*) ;;
    *) echo "ERROR: DEPLOY_DIR debe ser una ruta absoluta: ${DEPLOY_DIR}" >&2; exit 1 ;;
esac

case "${CONTAINER_NAME}" in
    ""|*[!A-Za-z0-9._-]*) echo "ERROR: CONTAINER_NAME inválido: ${CONTAINER_NAME}" >&2; exit 1 ;;
esac
case "${COMPOSE_SERVICE}" in
    ""|*[!A-Za-z0-9._-]*) echo "ERROR: COMPOSE_SERVICE inválido: ${COMPOSE_SERVICE}" >&2; exit 1 ;;
esac
case "${COMPOSE_FILE}" in
    ""|*[!A-Za-z0-9._-]*) echo "ERROR: COMPOSE_FILE inválido: ${COMPOSE_FILE}" >&2; exit 1 ;;
esac
case "${APP_PORT}" in
    ""|*[!0-9]*) echo "ERROR: APP_PORT inválido: ${APP_PORT}" >&2; exit 1 ;;
esac
case "${PROBE_PATH}" in
    /*) ;;
    *) echo "ERROR: PROBE_PATH debe empezar con /: ${PROBE_PATH}" >&2; exit 1 ;;
esac
case "${PROBE_PATH}" in
    *[!A-Za-z0-9._/?=-]*) echo "ERROR: PROBE_PATH tiene caracteres no permitidos: ${PROBE_PATH}" >&2; exit 1 ;;
esac

REMOTE_REPO="${DEPLOY_DIR}/${REMOTE_REPO_NAME}"
REMOTE_TMP="${DEPLOY_DIR}/.${REMOTE_REPO_NAME}.tmp"

# El compose usa env_file: ./.env.production (relativo a DEPLOY_DIR). Es un
# archivo de secretos que vive solo en el servidor; el workspace de Jenkins no
# lo trae (está en .gitignore) y el pipeline nunca lo sobrescribe.
ssh ${SSH_OPTS} "${SSH_TARGET}" "sh -s -- ${DEPLOY_DIR}" <<'REMOTE_ENV_CHECK'
set -eu
deploy_dir="$1"
env_file="${deploy_dir}/.env.production"
if [ ! -f "${env_file}" ]; then
    echo "ERROR: falta ${env_file} en el servidor." >&2
    echo "       Creá ese archivo (modo 600) con DB_HOST, DB_USER, DB_PASSWORD, DB_NAME, JWT_SECRET, AUTH_PASSWORD_HASH, SENTRY_DSN, NODE_ENV=production, HOST=0.0.0.0 y PORT=3000." >&2
    exit 1
fi
for key in NODE_ENV DB_HOST DB_USER DB_PASSWORD DB_NAME JWT_SECRET AUTH_PASSWORD_HASH; do
    if ! grep -q "^${key}=." "${env_file}"; then
        echo "ERROR: falta la clave ${key} (o está vacía) en ${env_file}." >&2
        exit 1
    fi
done
echo "  - .env.production remoto verificado (claves críticas presentes)"
REMOTE_ENV_CHECK

echo "  - Contexto de build: ${REMOTE_REPO}"
echo "  - Servicio compose: ${COMPOSE_SERVICE} (contenedor ${CONTAINER_NAME})"
echo "  - Compose a usar: ${DEPLOY_DIR}/${COMPOSE_FILE} (publicado desde el proyecto)"
echo "  - Entorno: ${DEPLOY_DIR}/.env.production (no se sincroniza)"

echo "================================================================"
echo " 3/5 Sincronizando código a ${SSH_TARGET}:${REMOTE_REPO}"
echo "================================================================"

# El Dockerfile reconstruye la imagen en el servidor: se excluyen artefactos
# locales (node_modules, coverage, dist...) y los archivos de entorno, que
# viven solo en el servidor o en el workspace de Jenkins y nunca se publican.
TAR_EXCLUDES=""
for EXCL in ./node_modules ./.git ./.github ./.agents ./.metadata ./.vscode ./.idea ./coverage ./dist ./.angular ./.vite ./logs ./*.tgz ./.env ./.env.local ./.env.production ./.scannerwork; do
    TAR_EXCLUDES="${TAR_EXCLUDES} --exclude=${EXCL}"
done

tar czf - -C "${WORKSPACE}" ${TAR_EXCLUDES} . | ssh ${SSH_OPTS} "${SSH_TARGET}" "set -e; mkdir -p '${DEPLOY_DIR}'; rm -rf '${REMOTE_TMP}'; mkdir -p '${REMOTE_TMP}'; tar xzf - -C '${REMOTE_TMP}'; rm -rf '${REMOTE_REPO}'; mv '${REMOTE_TMP}' '${REMOTE_REPO}'; echo '  - Código sincronizado correctamente (sin .env locales)'"

# Publicación del compose DEL PROYECTO: desde aquí el despliegue usa este
# archivo y deja de depender del docker-compose.yml de la máquina.
echo "  - Publicando ${PROJECT_COMPOSE} del proyecto en ${DEPLOY_DIR}/${COMPOSE_FILE}..."
REMOTE_COMPOSE_HASH="$(ssh ${SSH_OPTS} "${SSH_TARGET}" "set -e; cp -f '${REMOTE_REPO}/${PROJECT_COMPOSE}' '${DEPLOY_DIR}/${COMPOSE_FILE}'; sha256sum '${DEPLOY_DIR}/${COMPOSE_FILE}' | cut -d' ' -f1")"
if [ "${REMOTE_COMPOSE_HASH}" != "${PROJECT_COMPOSE_HASH}" ]; then
    echo "ERROR: el compose publicado en el servidor no coincide con el del proyecto." >&2
    echo "       local=${PROJECT_COMPOSE_HASH} remoto=${REMOTE_COMPOSE_HASH}" >&2
    exit 1
fi
echo "  - Compose del proyecto publicado (sha256 ${REMOTE_COMPOSE_HASH} verificado)"

# Se valida el compose después de sincronizar para que el contexto de build exista.
echo "  - Validando compose y servicio de la app..."
SERVICE_META="$(ssh ${SSH_OPTS} "${SSH_TARGET}" "sh -s -- ${DEPLOY_DIR} ${COMPOSE_FILE} ${COMPOSE_SERVICE}" <<'REMOTE_PREFLIGHT'
set -eu
compose_dir="$1"; compose_file="$2"; service="$3"
cd "${compose_dir}"
if [ ! -f "${compose_file}" ]; then
    echo "ERROR: no existe ${compose_dir}/${compose_file} en el servidor." >&2
    exit 1
fi
if docker compose version >/dev/null 2>&1; then
    DC="docker compose"
else
    DC="docker-compose"
fi
services="$($DC -f "${compose_file}" config --services)"
echo "  - Servicios definidos: $(echo ${services})"
echo "${services}" | grep -qx "${service}" || {
    echo "ERROR: el servicio '${service}' no está definido en ${compose_dir}/${compose_file}." >&2
    exit 1
}
service_config="$($DC -f "${compose_file}" config "${service}")"
if echo "${service_config}" | grep -qE '^[[:space:]]+build:'; then
    echo "HAS_BUILD=1"
else
    echo "HAS_BUILD=0"
fi
image="$(echo "${service_config}" | sed -n 's/^[[:space:]]*image:[[:space:]]*//p' | head -n 1)"
echo "COMPOSE_IMAGE=${image}"
REMOTE_PREFLIGHT
)"
echo "${SERVICE_META}"
HAS_BUILD="$(echo "${SERVICE_META}" | sed -n 's/^HAS_BUILD=//p')"
COMPOSE_IMAGE="$(echo "${SERVICE_META}" | sed -n 's/^COMPOSE_IMAGE=//p')"

if [ -n "${COMPOSE_IMAGE}" ]; then
    BUILD_MODE="docker"
    IMAGE_TAG="${COMPOSE_IMAGE}"
    echo "  - Imagen definida en el compose: ${IMAGE_TAG}"
elif [ "${HAS_BUILD}" = "1" ]; then
    BUILD_MODE="compose"
    IMAGE_TAG=""
    echo "  - El servicio no define 'image:'; se usará docker compose build"
else
    echo "ERROR: el servicio '${COMPOSE_SERVICE}' no define 'image:' ni 'build:' en ${COMPOSE_FILE}." >&2
    echo "       Añádelo al docker-compose.yml del proyecto y reintenta." >&2
    exit 1
fi

if [ -n "${IMAGE_TAG}" ]; then
    case "${IMAGE_TAG}" in
        *[!A-Za-z0-9._/:@-]*) echo "ERROR: nombre de imagen inválido: '${IMAGE_TAG}'" >&2; exit 1 ;;
    esac
fi

echo "================================================================"
echo " 4/5 Construyendo imagen en el servidor"
echo "================================================================"

BUILT_IMAGE_ID=""
if [ "${BUILD_MODE}" = "docker" ]; then
    # Se construye ANTES de detener el contenedor: si falla, sigue la versión vieja.
    ssh ${SSH_OPTS} "${SSH_TARGET}" "sh -s -- ${REMOTE_REPO} ${IMAGE_TAG}" <<'REMOTE_BUILD'
set -eu
repo="$1"; image="$2"
if [ ! -f "${repo}/Dockerfile" ]; then
    echo "ERROR: no se encontró ${repo}/Dockerfile en el servidor." >&2
    exit 1
fi
docker build -t "${image}" "${repo}"
echo "  - Imagen ${image} construida correctamente"
REMOTE_BUILD
    BUILT_IMAGE_ID="$(ssh ${SSH_OPTS} "${SSH_TARGET}" "sh -s -- ${IMAGE_TAG}" <<'REMOTE_IMAGE_ID'
set -eu
docker image inspect -f '{{.Id}}' "$1"
REMOTE_IMAGE_ID
)"
    echo "  - ID de la imagen construida: ${BUILT_IMAGE_ID}"
else
    ssh ${SSH_OPTS} "${SSH_TARGET}" "sh -s -- ${DEPLOY_DIR} ${COMPOSE_FILE} ${COMPOSE_SERVICE}" <<'REMOTE_COMPOSE_BUILD'
set -eu
compose_dir="$1"; compose_file="$2"; service="$3"
cd "${compose_dir}"
if docker compose version >/dev/null 2>&1; then
    DC="docker compose"
else
    DC="docker-compose"
fi
$DC -f "${compose_file}" build "${service}"
echo "  - Imagen construida correctamente (docker compose build)"
REMOTE_COMPOSE_BUILD
fi

echo "================================================================"
echo " 5/5 Deteniendo (si aplica) y levantando ${CONTAINER_NAME}"
echo "================================================================"

DEPLOY_LOG="$(mktemp 2>/dev/null || echo /tmp/deploy-free-games-node.log)"
ssh ${SSH_OPTS} "${SSH_TARGET}" "sh -s -- ${DEPLOY_DIR} ${COMPOSE_FILE} ${COMPOSE_SERVICE} ${CONTAINER_NAME}" > "${DEPLOY_LOG}" <<'REMOTE_DEPLOY'
set -eu
compose_dir="$1"; compose_file="$2"; service="$3"; container="$4"
cd "${compose_dir}"
if docker compose version >/dev/null 2>&1; then
    DC="docker compose"
else
    DC="docker-compose"
fi

if docker inspect "${container}" >/dev/null 2>&1; then
    EXISTING_PROJECT="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "${container}" 2>/dev/null || true)"
else
    EXISTING_PROJECT=""
fi

case "${EXISTING_PROJECT}" in
    ""|"<no value>"|"null")
        if docker inspect "${container}" >/dev/null 2>&1; then
            echo "  - Contenedor legado sin labels de Compose detectado: se retira ${container}."
            docker rm -f "${container}" >/dev/null
            WAS_RUNNING="no"
        else
            echo "  - El contenedor ${container} NO existe: se levanta desde cero."
            WAS_RUNNING="no"
        fi
        ;;
    *)
        if [ "$(docker inspect -f "{{.State.Running}}" "${container}" 2>/dev/null || true)" = "true" ]; then
            echo "  - El contenedor ${container} ESTABA EN EJECUCIÓN: se detiene para desplegar la nueva versión."
            $DC -f "${compose_file}" stop "${service}"
            WAS_RUNNING="si"
        else
            echo "  - El contenedor ${container} NO estaba corriendo (o no existe): se levanta desde cero."
            WAS_RUNNING="no"
        fi
        ;;
esac

echo "  - Levantando ${service} con la imagen recién construida..."
$DC -f "${compose_file}" up -d --force-recreate "${service}"

sleep 2
status="$(docker inspect -f "{{.State.Status}}" "${container}" 2>/dev/null || echo desconocido)"
image="$(docker inspect -f "{{.Image}}" "${container}" 2>/dev/null || echo desconocida)"
echo "  - Contenedor ${container}: estado=${status} imagen=${image} (corría antes: ${WAS_RUNNING})"
echo "CONTAINER_IMAGE_ID=${image}"
REMOTE_DEPLOY
cat "${DEPLOY_LOG}"
CONTAINER_IMAGE_ID="$(sed -n 's/^CONTAINER_IMAGE_ID=//p' "${DEPLOY_LOG}")"
rm -f "${DEPLOY_LOG}"

# Si construimos una imagen concreta, el contenedor debe estar corriendo ESA imagen.
if [ -n "${BUILT_IMAGE_ID}" ] && [ -n "${CONTAINER_IMAGE_ID}" ] && [ "${BUILT_IMAGE_ID}" != "${CONTAINER_IMAGE_ID}" ]; then
    echo "ERROR: el contenedor ${CONTAINER_NAME} no está usando la imagen recién construida." >&2
    echo "       Imagen construida:    ${BUILT_IMAGE_ID}" >&2
    echo "       Imagen del contenedor: ${CONTAINER_IMAGE_ID}" >&2
    echo "       Revisa que el servicio '${COMPOSE_SERVICE}' use 'image: ${IMAGE_TAG}' en ${COMPOSE_FILE}." >&2
    exit 1
fi

echo "  - Esperando respuesta HTTP en el puerto ${APP_PORT}${PROBE_PATH}..."
ssh ${SSH_OPTS} "${SSH_TARGET}" "sh -s -- ${APP_PORT} ${PROBE_PATH}" <<'REMOTE_HEALTH'
set -eu
port="$1"; path="$2"
attempt=0
while [ "${attempt}" -lt 30 ]; do
    attempt=$((attempt + 1))
    if curl -fsS -o /dev/null --max-time 5 "http://127.0.0.1:${port}${path}" 2>/dev/null; then
        echo "  - La aplicación respondió correctamente (intento ${attempt})."
        exit 0
    fi
    sleep 5
done
echo "ERROR: la aplicación no respondió en el puerto ${port}${path} tras 150 segundos." >&2
exit 1
REMOTE_HEALTH

ssh ${SSH_OPTS} "${SSH_TARGET}" "sh -s -- ${CONTAINER_NAME}" <<'REMOTE_CLEANUP'
set -eu
container="$1"
docker image prune -f >/dev/null 2>&1 || true
docker ps --filter "name=${container}" --format "  - {{.Names}} | {{.Image}} | {{.Status}} | {{.Ports}}"
REMOTE_CLEANUP

echo "================================================================"
echo " Despliegue completado: http://${DEPLOY_HOST}:${APP_PORT}"
echo "================================================================"
'''
                    }
                }
            }
        }

    }

    post {

    success {
        echo "Pipeline SUCCESS - Version published: ${env.APP_VERSION}"
    }

    failure {
        echo "Pipeline FAILED"
        echo "Si el fallo fue en el despliegue: ssh spentpark@${params.DEPLOY_HOST ?: '192.168.1.82'} docker logs --tail 200 ${params.CONTAINER_NAME ?: 'free-games-node'}"
    }

    always {
        echo "Pipeline finished"
    }

}
}
