# Any container host. After `node build.mjs`: docker build -t mutinybim-render-worker dist/container
FROM node:22-bookworm-slim
COPY server.mjs /app/server.mjs
USER node
EXPOSE 8080
CMD ["node", "/app/server.mjs"]
