# Imagen de producción de Quinta León
FROM node:22-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    DATABASE_PATH=/app/data/quinta-leon.db \
    UPLOADS_DIR=/app/uploads

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY server ./server
COPY public ./public
COPY scripts ./scripts

# La base de datos y las fotos deben guardarse en un volumen persistente
RUN mkdir -p /app/data /app/uploads && chown -R node:node /app/data /app/uploads
VOLUME ["/app/data", "/app/uploads"]

USER node
EXPOSE 3000
CMD ["node", "server/server.js"]
