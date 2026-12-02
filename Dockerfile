# syntax=docker/dockerfile:1
# The API's production image. One process, plain HTTP on :3001, behind a gateway that terminates TLS
# (docs: apps/api/docs/operations/running-in-production.md).
#
#   docker build -t course-catalogue-api .
#   docker run --rm -e DATABASE_URL=... course-catalogue-api node src/migrate.ts   # once per deploy
#   docker run -p 3001:3001 -e DATABASE_URL=... -e JWT_SECRET=... course-catalogue-api

FROM node:24-slim AS build
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --filter @catalogue/api... \
  && pnpm --filter @catalogue/core build \
  && pnpm --filter @catalogue/api deploy --prod --legacy /out

FROM node:24-slim
# Unset NODE_ENV already means production; saying so keeps the image's intent readable.
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out .
USER node
EXPOSE 3001
# Node strips the types: the image runs src/*.ts as the tests do, with no build step to drift.
CMD ["node", "--import", "./src/instrumentation.ts", "src/server.ts"]
