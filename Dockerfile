# Imagen de producción de free-games-node.
#
#   docker build -t free-games-node .
#   docker run --rm -p 3003:3003 --env-file .env free-games-node
#
# No copia `.env` ni secretos dentro de la imagen: la configuración entra por
# variables de entorno en tiempo de ejecución. En producción la app falla
# cerrada si faltan JWT_SECRET o AUTH_PASSWORD_HASH.
FROM node:24

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3003

WORKDIR /usr/src/app

# Copiar primero los manifiestos para aprovechar la caché de capas.
COPY --chown=node:node package*.json ./

# Instalación reproducible, solo dependencias de producción, sin scripts.
RUN npm ci --omit=dev --ignore-scripts && chown -R node:node /usr/src/app

# Solo el código necesario para ejecutar el servicio (sin tests, .env ni .git).
COPY --chown=node:node src/ ./src/

# Ejecutar como el usuario no-root que ya trae la imagen oficial.
USER node

EXPOSE 3003

# /health es público y no toca la base de datos.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then((res) => process.exit(res.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["npm", "start"]
