# zkzok worker image (P2-09, ADR-0019). Build from the repository root:
#   docker build -f apps/worker/Dockerfile -t zkzok-worker .
# Same layout as the API image (Node runs the TypeScript sources), but on Debian: Temporal's
# native core and the workflow bundler (swc) ship glibc binaries only, not musl (Alpine).
# Base image version: ADR-0009 (Node 26 LTS), checked by `pnpm deps:fresh`.

FROM node:26-trixie-slim AS install
WORKDIR /repo
# Optional `ca_bundle` build secret, as in the API image: mounted only while downloading.
ENV CA_SECRET=/run/secrets/ca_bundle
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .pnpmfile.cjs ./
RUN --mount=type=secret,id=ca_bundle,required=false \
    if [ -f "$CA_SECRET" ]; then export NODE_EXTRA_CA_CERTS="$CA_SECRET"; fi; \
    npm install -g "pnpm@$(node -p "require('./package.json').packageManager.split('@')[1]")"
COPY apps/worker/package.json apps/worker/
COPY packages/app-sdk/package.json packages/app-sdk/
COPY packages/config/package.json packages/config/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/i18n/package.json packages/i18n/
COPY tools/design-tokens/package.json tools/design-tokens/
COPY first-party-apps/payments/package.json first-party-apps/payments/
RUN --mount=type=secret,id=ca_bundle,required=false \
    if [ -f "$CA_SECRET" ]; then export NODE_EXTRA_CA_CERTS="$CA_SECRET" SSL_CERT_FILE="$CA_SECRET"; fi; \
    pnpm install --frozen-lockfile --prod --ignore-scripts --filter "@zkzok/worker..."
# Temporal's native core ships its Rust sources too (only used to build from source). Its
# Cargo.lock lists crates of tools that are not in the prebuilt binary (e.g. the AWS SDK),
# which scanners report; the sources are not needed to run, so they are left out.
RUN rm -rf node_modules/.pnpm/@temporalio+core-bridge@*/node_modules/@temporalio/core-bridge/sdk-core
COPY apps/worker/src apps/worker/src
COPY packages/app-sdk/src packages/app-sdk/src
COPY packages/config/src packages/config/src
COPY packages/core/src packages/core/src
COPY packages/db/src packages/db/src
COPY packages/i18n/src packages/i18n/src
# The payment apps' adapters: refunds go to each store's provider (P5-06).
COPY first-party-apps/payments/src first-party-apps/payments/src
# The contrast rules the online store's theme colour uses (P3-05a).
COPY tools/design-tokens/src/contrast.ts tools/design-tokens/src/contrast.ts

FROM node:26-trixie-slim
ENV NODE_ENV=production
# Security updates the base image does not have yet; the worker never runs npm, so it is
# removed with its bundled packages, as in the API image.
RUN apt-get update --error-on=any \
    && apt-get upgrade -y --no-install-recommends \
    && rm -rf /var/lib/apt/lists/* /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
COPY --from=install /repo /repo
USER node
WORKDIR /repo/apps/worker
CMD ["node", "src/main.ts"]
