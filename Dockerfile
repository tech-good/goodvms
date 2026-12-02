# syntax=docker/dockerfile:1
# One image for the app and the worker, built from this fork's own code so
# an organisation's extensions are included.

FROM node:26-bookworm-slim AS build
WORKDIR /src
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts && npm rebuild esbuild
COPY . .
RUN npm run build

FROM node:26-bookworm-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 \
    HOST=0.0.0.0 PORT=8080 VMS_KEY_FILE=/etc/vms/keys.json
WORKDIR /app

# pg_dump for backups (OPS-3), from PostgreSQL's own repository, matching
# the database's major version.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && install -d /usr/share/postgresql-common/pgdg \
 && curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc \
 && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends postgresql-client-18 \
 && apt-get purge -y curl && apt-get autoremove -y && rm -rf /var/lib/apt/lists/*

# A non-root user (HRD-6). The code stays owned by root, so the app can't
# change it; the key file's and backups' directories belong to the app's user.
RUN groupadd --system --gid 10001 vms \
 && useradd --system --uid 10001 --gid vms --home-dir /nonexistent --shell /usr/sbin/nologin vms \
 && mkdir -p /etc/vms /backups && chown vms:vms /etc/vms /backups && chmod 700 /etc/vms /backups

COPY --from=build /src/.next/standalone ./
COPY --from=build /src/.next/static ./.next/static
COPY --from=build /src/public ./public
COPY --from=build /src/dist ./dist
COPY --from=build /src/drizzle ./drizzle
COPY --from=build /src/data ./data

USER vms
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 8080) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist/app.mjs"]
