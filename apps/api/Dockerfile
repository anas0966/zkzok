# zkzok API image (P0-12). Build from the repository root:
#   docker build -f apps/api/Dockerfile -t zkzok-api .
# Node runs the TypeScript sources directly (type stripping), which Node refuses inside
# node_modules, so the workspace layout is kept and workspace packages stay links to their
# sources. Base image version: ADR-0009 (Node 26 LTS), checked by `pnpm deps:fresh`.

FROM node:26-alpine AS install
WORKDIR /repo
# Optional `ca_bundle` build secret: an extra CA for networks with a TLS-inspecting proxy.
# It is mounted only while downloading and never stored in the image. Without it, nothing
# changes. Example: docker build --secret id=ca_bundle,src=<bundle.crt> …
ENV CA_SECRET=/run/secrets/ca_bundle
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .pnpmfile.cjs ./
# The pnpm version comes from package.json `packageManager`, so it is pinned in one place.
RUN --mount=type=secret,id=ca_bundle,required=false \
    if [ -f "$CA_SECRET" ]; then export NODE_EXTRA_CA_CERTS="$CA_SECRET"; fi; \
    npm install -g "pnpm@$(node -p "require('./package.json').packageManager.split('@')[1]")"
COPY apps/api/package.json apps/api/
COPY packages/app-sdk/package.json packages/app-sdk/
COPY first-party-apps/payments/package.json first-party-apps/payments/
COPY packages/config/package.json packages/config/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/i18n/package.json packages/i18n/
COPY tools/design-tokens/package.json tools/design-tokens/
RUN --mount=type=secret,id=ca_bundle,required=false \
    if [ -f "$CA_SECRET" ]; then export NODE_EXTRA_CA_CERTS="$CA_SECRET" SSL_CERT_FILE="$CA_SECRET"; fi; \
    pnpm install --frozen-lockfile --prod --ignore-scripts --filter "@zkzok/api..."
# Temporal's native core (a dependency of @zkzok/core's worker code, P2-09) ships its Rust
# sources too, only used to build from source; its Cargo.lock lists crates of tools that are
# not in the prebuilt binary (e.g. the AWS SDK), which scanners report. Not needed to run.
RUN rm -rf node_modules/.pnpm/@temporalio+core-bridge@*/node_modules/@temporalio/core-bridge/sdk-core
COPY apps/api/src apps/api/src
COPY packages/app-sdk/src packages/app-sdk/src
COPY first-party-apps/payments/src first-party-apps/payments/src
COPY packages/config/src packages/config/src
COPY packages/core/src packages/core/src
COPY packages/db/src packages/db/src
COPY packages/db/migrations packages/db/migrations
COPY packages/i18n/src packages/i18n/src
# The contrast rules the online store's theme colour uses (P3-05a).
COPY tools/design-tokens/src/contrast.ts tools/design-tokens/src/contrast.ts

FROM node:26-alpine
ENV NODE_ENV=production \
    API_HOST=0.0.0.0 \
    API_PORT=3000
# Security updates the base image does not have yet (as the worker image does; Trivy found
# busybox's in P3-05a). The API never runs npm, so it is removed with its bundled packages:
# less to attack and no inherited vulnerabilities (Trivy found npm's bundled tar in P0-15).
RUN apk upgrade --no-cache \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
# Files stay owned by root and read-only for the unprivileged `node` user that runs the API.
COPY --from=install /repo /repo
USER node
WORKDIR /repo/apps/api
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.API_PORT}/health/live`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "src/main.ts"]
