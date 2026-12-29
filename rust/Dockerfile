# syntax=docker/dockerfile:1.20
#
# The `weldsuite` image (ADR OPS-013): the Rust backend, one binary on
# distroless, run as nonroot, and the platform SPA it serves from /srv/spa on
# the same origin (SPA_DIR, bins/weldsuite/src/spa.rs), and the helpdesk
# widget it serves from /srv/helpdesk-widget on the widget's own hosts
# (HELPDESK_WIDGET_DIR, HELPDESK_WIDGET_HOSTS). For linux/amd64 and
# linux/arm64. The build stages run on the build machine's own platform: Rust
# cross-compiles for the target, so an arm64 image doesn't build under
# emulation, and the SPA is the same JavaScript for both.
#
# The context is the repo root, because the SPA builds in the pnpm workspace
# and `weldsuite migrate` embeds the journaled Drizzle migrations;
# rust/Dockerfile.dockerignore keeps it to what the stages read.
#
#   docker build -f rust/Dockerfile -t weldsuite:dev .
#   docker buildx build -f rust/Dockerfile --platform linux/amd64,linux/arm64 .
#   docker run --env-file .env -p 8080:8080 weldsuite:dev   (command defaults to `serve`)
#
# The WeldSign signer portal's Node container (ADR FE-017) and the staff admin
# console's (ADR FE-018) are targets of the same file:
#
#   docker build -f rust/Dockerfile --target sign-portal -t weldsuite-sign-portal:dev .
#   docker build -f rust/Dockerfile --target forms-portal -t weldsuite-forms-portal:dev .
#   docker build -f rust/Dockerfile --target pay-portal -t weldsuite-pay-portal:dev .
#   docker build -f rust/Dockerfile --target present-portal -t weldsuite-present-portal:dev .
#   docker build -f rust/Dockerfile --target meet-portal -t weldsuite-meet-portal:dev .
#   docker build -f rust/Dockerfile --target booking-portal -t weldsuite-booking-portal:dev .
#   docker build -f rust/Dockerfile --target bound-portal -t weldsuite-bound-portal:dev .
#   docker build -f rust/Dockerfile --target docs -t weldsuite-docs:dev .
#   docker build -f rust/Dockerfile --target api-docs -t weldsuite-api-docs:dev .
#   docker build -f rust/Dockerfile --target storefront -t weldsuite-storefront:dev .
#   docker build -f rust/Dockerfile --target admin -t weldsuite-admin:dev .
#   docker build -f rust/Dockerfile --target collab-rooms -t weldsuite-collab-rooms:dev .
#   docker build -f rust/Dockerfile --target call-worker -t weldsuite-call-worker:dev .

ARG RUST_VERSION=1.99.1
ARG NODE_VERSION=22
# The platform being built, for the call worker's `FROM libwebrtc-${TARGETARCH}`.
ARG TARGETARCH

# ── The frontends' dependencies ─────────────────────────────────────────────
# The manifests alone first, so the install stays cached until a dependency
# changes. Only the platform's, the portals', the admin console's, the
# storefront renderer's, the pay portal's, WeldBound's portal and the helpdesk
# widget's (`--filter <app>...`).
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-bookworm-slim AS web-deps
ENV CI=true \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    PNPM_HOME=/pnpm
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY patches patches
COPY --parents apps/web/platform/package.json apps/web/sign-portal/package.json apps/web/forms-portal/package.json apps/web/admin/package.json apps/web/storefront/package.json apps/web/pay-portal/package.json apps/web/present-portal/package.json apps/web/meet-portal/package.json apps/web/booking-portal/package.json apps/web/bound-portal/package.json apps/web/helpdesk-widget/package.json packages/*/*/package.json ./
RUN --mount=type=cache,id=weldsuite-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts --store-dir /pnpm/store \
      --filter platform... --filter sign-portal... --filter forms-portal... --filter admin... \
      --filter storefront... --filter pay-portal... --filter present-portal... --filter meet-portal... --filter booking-portal... --filter bound-portal... --filter helpdesk-widget... --filter @weldsuite/panel-sdk
COPY packages packages

# ── The platform SPA, built for Kubernetes ──────────────────────────────────
# The app reads /config.json before it starts and calls the API on its own
# origin (apps/web/platform/lib/runtime-config.ts). Nothing else is baked in:
# one image serves every cluster. Then a .br and a .gz of every text file.
# The build peaks at about 5.5 GB of heap with the 36 translation memories
# (packages/core/i18n/src/catalogs); 8 GB leaves the GC room.
FROM web-deps AS spa
COPY apps/web/platform apps/web/platform
COPY rust/docker/precompress.mjs /usr/local/lib/precompress.mjs
RUN set -eux; \
    cd apps/web/platform; \
    NODE_OPTIONS=--max-old-space-size=8192 pnpm build; \
    rm -f dist/stats.html; \
    UV_THREADPOOL_SIZE=16 node /usr/local/lib/precompress.mjs dist; \
    mv dist /spa

# ── WeldDesk's helpdesk widget, the iframe app customers' sites embed ───────
# apps/web/helpdesk-widget, built to call the widget API on its own origin
# (/public/helpdesk-widget): the server serves it on HELPDESK_WIDGET_HOSTS
# (widget.<domain>), never on the platform's origin, so one build serves
# every cluster. Sites point the SDK's api.baseUrl at https://widget.<domain>.
FROM web-deps AS helpdesk-widget
COPY apps/web/helpdesk-widget apps/web/helpdesk-widget
COPY rust/docker/precompress.mjs /usr/local/lib/precompress.mjs
RUN set -eux; \
    cd apps/web/helpdesk-widget; \
    VITE_WIDGET_API_URL=/public/helpdesk-widget VITE_VERCEL_ANALYTICS=off pnpm build; \
    node /usr/local/lib/precompress.mjs dist; \
    mv dist /helpdesk-widget

# ── WeldDocs', WeldSheets' and WeldBoard's rooms (rust/docs/collab-rooms.md) ─
# DocRoom, SheetRoom and BoardRoom (packages/domains/{docs,sheets,board})
# with the Node runtime of apps/tools/collab-rooms, bundled into one file by
# esbuild.
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-bookworm-slim AS collab-rooms-build
ENV CI=true \
    PNPM_HOME=/pnpm
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY patches patches
COPY --parents apps/tools/collab-rooms/package.json packages/*/*/package.json ./
RUN --mount=type=cache,id=weldsuite-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts --store-dir /pnpm/store \
      --filter collab-rooms...
COPY packages packages
COPY apps/tools/collab-rooms apps/tools/collab-rooms
RUN set -eux; \
    cd apps/tools/collab-rooms; \
    node build.mjs; \
    mkdir /collab; \
    mv dist/server.mjs dist/server.mjs.map /collab/

# The rooms' container: Node and the bundle (configured by the Helm chart's
# collabRooms values: S3, the master database, COLLAB_ROOMS_SECRET).
FROM gcr.io/distroless/nodejs22-debian12:nonroot AS collab-rooms
LABEL org.opencontainers.image.title="weldsuite-collab-rooms" \
      org.opencontainers.image.description="WeldDocs', WeldSheets' and WeldBoard's collaborative rooms for the Kubernetes editions" \
      org.opencontainers.image.source="https://github.com/weldsuite/weldsuite" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
WORKDIR /app
COPY --from=collab-rooms-build /collab /app
ENV NODE_ENV=production \
    PORT=8090
USER nonroot:nonroot
EXPOSE 8090
CMD ["--enable-source-maps", "server.mjs"]

# ── WeldPanel's browser SDK and its plugins, the scripts the collector ──────
# serves as /s.js, /rec.js (recordings) and /v.js (web vitals)
FROM web-deps AS panel-sdk
RUN set -eux; \
    cd packages/sdk/panel-sdk; \
    pnpm build; \
    mkdir /panel; \
    mv dist/panel.global.js dist/panel-recorder.global.js dist/panel-vitals.global.js /panel/

# ── WeldPanel's visitor geo: DB-IP's IP to City Lite and IP to ASN Lite ─────
# (CC BY 4.0, https://db-ip.com), the files the collector looks a visitor's
# address up in: the place when no proxy sent geo headers (the default of
# PANEL_GEOIP_FILE), and the network for the bot filter (PANEL_ASN_FILE).
# DB-IP publishes new ones on the first of each month.
# CI passes the build's day as GEOIP_DATE, so this layer is fetched again at
# most daily; the files are dated by their release, so the image layer only
# changes with a new one. A local build without it keeps its first download.
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-bookworm-slim AS geoip
ARG GEOIP_DATE=
COPY rust/docker/fetch-geoip.mjs /usr/local/lib/fetch-geoip.mjs
RUN node /usr/local/lib/fetch-geoip.mjs /geoip

# ── The sign portal, TanStack Start's Node build ────────────────────────────
FROM web-deps AS sign-portal-build
COPY apps/web/sign-portal apps/web/sign-portal
RUN set -eux; \
    cd apps/web/sign-portal; \
    pnpm build:node; \
    echo '{"type":"module"}' > dist/package.json; \
    mkdir /portal; \
    mv dist node /portal/

# The portal's container: Node, the build, and nothing else (every
# dependency is bundled). Configured by SIGN_PORTAL_BACKEND=rust,
# SIGN_PORTAL_BACKEND_URL and SIGN_PORTAL_SECRET (the Helm chart sets them).
FROM gcr.io/distroless/nodejs22-debian12:nonroot AS sign-portal
LABEL org.opencontainers.image.title="weldsuite-sign-portal" \
      org.opencontainers.image.description="The WeldSign signer portal for the Kubernetes editions" \
      org.opencontainers.image.source="https://github.com/weldsuite/weldsuite" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
WORKDIR /app
COPY --from=sign-portal-build /portal /app
ENV NODE_ENV=production \
    PORT=3000 \
    SIGN_PORTAL_BACKEND=rust
USER nonroot:nonroot
EXPOSE 3000
CMD ["node/server.mjs"]

# ── The forms portal (WeldForms respondent page), TanStack Start's Node build ──
FROM web-deps AS forms-portal-build
COPY apps/web/forms-portal apps/web/forms-portal
RUN set -eux;     cd apps/web/forms-portal;     pnpm build:node;     echo '{"type":"module"}' > dist/package.json;     mkdir /portal;     mv dist node /portal/

# Node, the build and nothing else (every dependency is bundled). Configured by
# FORMS_PORTAL_BACKEND_URL, FORMS_PORTAL_SECRET and FORMS_PORTAL_TRUSTED_PROXIES
# (the Helm chart sets them).
FROM gcr.io/distroless/nodejs22-debian12:nonroot AS forms-portal
LABEL org.opencontainers.image.title="weldsuite-forms-portal"       org.opencontainers.image.description="The WeldForms respondent page for the Kubernetes editions"       org.opencontainers.image.source="https://github.com/weldsuite/weldsuite"       org.opencontainers.image.licenses="AGPL-3.0-only"
WORKDIR /app
COPY --from=forms-portal-build /portal /app
ENV NODE_ENV=production \
    PORT=3000
USER nonroot:nonroot
EXPOSE 3000
CMD ["node/server.mjs"]

# ── WeldCommerce's storefront renderer, TanStack Start's Node build ─────────
# The builder shops' pages (ADR COM-015), behind the server's storefront edge.
FROM web-deps AS storefront-build
COPY apps/web/storefront apps/web/storefront
RUN set -eux; \
    cd apps/web/storefront; \
    pnpm build:node; \
    echo '{"type":"module"}' > dist/package.json; \
    mkdir /storefront; \
    mv dist node /storefront/

# Node, the build and nothing else (every dependency is bundled). Configured
# by STOREFRONT_API_URL, STOREFRONT_RENDERER_SECRET, STOREFRONT_EDITOR_ORIGINS
# and FORMS_PORTAL_URL (the Helm chart sets them); only the edge reaches it.
FROM gcr.io/distroless/nodejs22-debian12:nonroot AS storefront
LABEL org.opencontainers.image.title="weldsuite-storefront" \
      org.opencontainers.image.description="WeldCommerce's online store renderer for the Kubernetes editions" \
      org.opencontainers.image.source="https://github.com/weldsuite/weldsuite" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
WORKDIR /app
COPY --from=storefront-build /storefront /app
ENV NODE_ENV=production \
    PORT=3000
USER nonroot:nonroot
EXPOSE 3000
CMD ["node/server.mjs"]

# ── WeldSlides' present portal (audience page), TanStack Start's Node build ──
FROM web-deps AS present-portal-build
COPY apps/web/present-portal apps/web/present-portal
RUN set -eux; \
    cd apps/web/present-portal; \
    pnpm build:node; \
    echo '{"type":"module"}' > dist/package.json; \
    mkdir /portal; \
    mv dist node /portal/

# Node, the build and nothing else (every dependency is bundled). Configured
# by PRESENT_PORTAL_BACKEND_URL (the Helm chart sets it). The join code and a
# link's token are the only credentials: no secret.
FROM gcr.io/distroless/nodejs22-debian12:nonroot AS present-portal
LABEL org.opencontainers.image.title="weldsuite-present-portal" \
      org.opencontainers.image.description="WeldSlides' audience page for the Kubernetes editions" \
      org.opencontainers.image.source="https://github.com/weldsuite/weldsuite" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
WORKDIR /app
COPY --from=present-portal-build /portal /app
ENV NODE_ENV=production \
    PORT=3000
USER nonroot:nonroot
EXPOSE 3000
CMD ["node/server.mjs"]

# ── WeldMeet's meet portal (guest page), TanStack Start's Node build ────────
FROM web-deps AS meet-portal-build
COPY apps/web/meet-portal apps/web/meet-portal
RUN set -eux; \
    cd apps/web/meet-portal; \
    pnpm build:node; \
    echo '{"type":"module"}' > dist/package.json; \
    mkdir /portal; \
    mv dist node /portal/

# Node, the build and nothing else (every dependency is bundled). Configured
# by MEET_PORTAL_BACKEND_URL, MEET_PORTAL_PUBLIC_URL, MEET_PORTAL_APP_URL and
# MEET_PORTAL_MEDIA_ORIGINS (the Helm chart sets them); it passes
# /public/meet/* and the meeting chat socket (/ws/chat/meet_*) on to that
# server. The meeting's join code is the only credential: no secret.
FROM gcr.io/distroless/nodejs22-debian12:nonroot AS meet-portal
LABEL org.opencontainers.image.title="weldsuite-meet-portal" \
      org.opencontainers.image.description="WeldMeet's guest page for the Kubernetes editions" \
      org.opencontainers.image.source="https://github.com/weldsuite/weldsuite" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
WORKDIR /app
COPY --from=meet-portal-build /portal /app
ENV NODE_ENV=production \
    PORT=3000
USER nonroot:nonroot
EXPOSE 3000
CMD ["node/server.mjs"]

# ── WeldCalendar's booking portal (public booking page), TanStack Start's Node build ──
FROM web-deps AS booking-portal-build
COPY apps/web/booking-portal apps/web/booking-portal
RUN set -eux; \
    cd apps/web/booking-portal; \
    pnpm build:node; \
    echo '{"type":"module"}' > dist/package.json; \
    mkdir /portal; \
    mv dist node /portal/

# Node, the build and nothing else (every dependency is bundled). Configured
# by BOOKING_PORTAL_BACKEND_URL, BOOKING_PORTAL_PUBLIC_URL and
# BOOKING_PORTAL_APP_URL (the Helm chart sets them); it passes
# /public/booking/* on to that server. A booking's manage link token is the
# only credential: no secret.
FROM gcr.io/distroless/nodejs22-debian12:nonroot AS booking-portal
LABEL org.opencontainers.image.title="weldsuite-booking-portal" \
      org.opencontainers.image.description="WeldCalendar's public booking page for the Kubernetes editions" \
      org.opencontainers.image.source="https://github.com/weldsuite/weldsuite" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
WORKDIR /app
COPY --from=booking-portal-build /portal /app
ENV NODE_ENV=production \
    PORT=3000
USER nonroot:nonroot
EXPOSE 3000
CMD ["node/server.mjs"]

# ── WeldBooks' pay portal (public invoice and quote page), TanStack Start's Node build ──
FROM web-deps AS pay-portal-build
COPY apps/web/pay-portal apps/web/pay-portal
RUN set -eux; \
    cd apps/web/pay-portal; \
    pnpm build:node; \
    echo '{"type":"module"}' > dist/package.json; \
    mkdir /portal; \
    mv dist node /portal/

# Node, the build and nothing else (every dependency is bundled). Configured
# by PAY_PORTAL_BACKEND_URL and PAY_PORTAL_PUBLIC_URL (the Helm chart sets
# them). The link's token is the only credential: no secret.
FROM gcr.io/distroless/nodejs22-debian12:nonroot AS pay-portal
LABEL org.opencontainers.image.title="weldsuite-pay-portal" \
      org.opencontainers.image.description="WeldBooks' public invoice and quote page for the Kubernetes editions" \
      org.opencontainers.image.source="https://github.com/weldsuite/weldsuite" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
WORKDIR /app
COPY --from=pay-portal-build /portal /app
ENV NODE_ENV=production \
    PORT=3000
USER nonroot:nonroot
EXPOSE 3000
CMD ["node/server.mjs"]

# ── WeldBound's portal (the link domain's recipient pages), TanStack Start's Node build ──
FROM web-deps AS bound-portal-build
COPY apps/web/bound-portal apps/web/bound-portal
RUN set -eux; \
    cd apps/web/bound-portal; \
    pnpm build:node; \
    echo '{"type":"module"}' > dist/package.json; \
    mkdir /portal; \
    mv dist node /portal/

# Node, the build and nothing else (every dependency is bundled). Configured
# by BOUND_PORTAL_BACKEND_URL (the Helm chart sets it); it passes
# /public/bound/* on to that server. The link's token is the only credential:
# no secret.
FROM gcr.io/distroless/nodejs22-debian12:nonroot AS bound-portal
LABEL org.opencontainers.image.title="weldsuite-bound-portal" \
      org.opencontainers.image.description="WeldBound's unsubscribe, preferences and confirmation pages for the Kubernetes editions" \
      org.opencontainers.image.source="https://github.com/weldsuite/weldsuite" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
WORKDIR /app
COPY --from=bound-portal-build /portal /app
ENV NODE_ENV=production \
    PORT=3000
USER nonroot:nonroot
EXPOSE 3000
CMD ["node/server.mjs"]

# ── The help site (help.<domain>), TanStack Start's Node build ──────────────
# Its dependencies are installed here, not in web-deps: the guides' capture
# tooling (Playwright, ffmpeg, sharp) is in its devDependencies, and no other
# image should carry it. The build compiles the Markdoc guides; the browser's
# text files get a .br and a .gz next to them, which node/server.mjs sends.
FROM web-deps AS docs-build
COPY apps/web/docs/package.json apps/web/docs/package.json
RUN --mount=type=cache,id=weldsuite-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts --store-dir /pnpm/store --filter docs...
COPY apps/web/docs apps/web/docs
COPY rust/docker/precompress.mjs /usr/local/lib/precompress.mjs
RUN set -eux; \
    cd apps/web/docs; \
    pnpm build; \
    node /usr/local/lib/precompress.mjs dist/client; \
    echo '{"type":"module"}' > dist/package.json; \
    mkdir /docs; \
    mv dist node /docs/

# Node, the build and nothing else (every dependency is bundled; the guides'
# images and videos are in dist/client). No configuration, no secret.
FROM gcr.io/distroless/nodejs22-debian12:nonroot AS docs
LABEL org.opencontainers.image.title="weldsuite-docs" \
      org.opencontainers.image.description="WeldSuite's help site for the Kubernetes editions" \
      org.opencontainers.image.source="https://github.com/weldsuite/weldsuite" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
WORKDIR /app
COPY --from=docs-build /docs /app
ENV NODE_ENV=production \
    PORT=3000
USER nonroot:nonroot
EXPOSE 3000
CMD ["node/server.mjs"]

# ── The API docs (docs.<domain>), TanStack Start's Node build ───────────────
# The public reference of the External API. Its dependencies (MDX, shiki,
# FlexSearch) are installed here, not in web-deps: no other image needs them.
# The build compiles the MDX pages; the browser's text files get a .br and a
# .gz next to them, which node/server.mjs sends.
FROM web-deps AS api-docs-build
COPY apps/web/api-docs/package.json apps/web/api-docs/package.json
RUN --mount=type=cache,id=weldsuite-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts --store-dir /pnpm/store --filter api-docs...
COPY apps/web/api-docs apps/web/api-docs
COPY rust/docker/precompress.mjs /usr/local/lib/precompress.mjs
RUN set -eux; \
    cd apps/web/api-docs; \
    pnpm build; \
    node /usr/local/lib/precompress.mjs dist/client; \
    echo '{"type":"module"}' > dist/package.json; \
    mkdir /api-docs; \
    mv dist node /api-docs/

# Node, the build and nothing else (every dependency is bundled). No
# configuration, no secret.
FROM gcr.io/distroless/nodejs22-debian12:nonroot AS api-docs
LABEL org.opencontainers.image.title="weldsuite-api-docs" \
      org.opencontainers.image.description="WeldSuite's API reference for the Kubernetes editions" \
      org.opencontainers.image.source="https://github.com/weldsuite/weldsuite" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
WORKDIR /app
COPY --from=api-docs-build /api-docs /app
ENV NODE_ENV=production \
    PORT=3000
USER nonroot:nonroot
EXPOSE 3000
CMD ["node/server.mjs"]

# ── The staff admin console, TanStack Start's Node build (ADR FE-018) ───────
# `build:node` also checks the bundle carries no Clerk, Neon driver or
# Cloudflare runtime module (apps/web/admin/scripts/check-node-build.mjs).
FROM web-deps AS admin-build
COPY apps/web/admin apps/web/admin
RUN set -eux; \
    cd apps/web/admin; \
    pnpm build:node; \
    echo '{"type":"module"}' > dist/package.json; \
    mkdir /admin; \
    mv dist node /admin/

# The console's container: Node and the build (every dependency is bundled).
# Configured by the Helm chart's admin values: the master database and the
# keys that open the tenants' stored URLs, OIDC sign-in (ADMIN_OIDC_*,
# ADMIN_PUBLIC_URL, ADMIN_SESSION_SECRET) and the SMTP relay.
FROM gcr.io/distroless/nodejs22-debian12:nonroot AS admin
LABEL org.opencontainers.image.title="weldsuite-admin" \
      org.opencontainers.image.description="The staff admin console for the Kubernetes editions" \
      org.opencontainers.image.source="https://github.com/weldsuite/weldsuite" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
WORKDIR /app
COPY --from=admin-build /admin /app
ENV NODE_ENV=production \
    PORT=3000
USER nonroot:nonroot
EXPOSE 3000
CMD ["node/server.mjs"]

# ── The call worker's libwebrtc (TASK-400) ──────────────────────────────────
# webrtc-sys (under the `livekit` crate) links a prebuilt libwebrtc from
# livekit/rust-sdks' releases and would download it, unchecked, in its build
# script. These stages fetch the exact zips webrtc-sys-build 0.3.22 asks for
# (its WEBRTC_TAG, webrtc-sys 0.4.1 / livekit 0.14.0 in bins/call-worker's
# Cargo.lock) with a sha256 check, and the build points LK_CUSTOM_WEBRTC at
# the one for the image's platform. The digests are the ones GitHub shows on
# the release assets. Bump the tag and the digests together with `livekit`
# (`gh api repos/livekit/rust-sdks/releases/tags/<tag> --jq '.assets[] |
# [.name,.digest]'`).
#
# The zip is unpacked to /libwebrtc whatever its platform's folder is called.
# It carries its own Debian bullseye sysroot (the glib headers webrtc-sys
# compiles against), so each stage checks that.
FROM --platform=$BUILDPLATFORM debian:bookworm-slim AS libwebrtc-amd64
ADD --checksum=sha256:f132b5744dc5b3d0a4a5cf5e06b8331a0a71fc955e73901cacb9f0ca027031fa \
    https://github.com/livekit/rust-sdks/releases/download/webrtc-a6e4448/webrtc-linux-x64-release.zip /libwebrtc.zip
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends unzip; \
    unzip -q /libwebrtc.zip -d /unpacked; \
    mv /unpacked/linux-x64-release /libwebrtc; \
    test -f /libwebrtc/lib/libwebrtc.a; \
    test -f /libwebrtc/webrtc.ninja; \
    test -d /libwebrtc/include/build/linux/debian_bullseye_amd64-sysroot/usr/include/glib-2.0

FROM --platform=$BUILDPLATFORM debian:bookworm-slim AS libwebrtc-arm64
ADD --checksum=sha256:a64d2f14e125e51ceb7a855527401df0d3fce21772c67e2aef95afff0caebdf3 \
    https://github.com/livekit/rust-sdks/releases/download/webrtc-a6e4448/webrtc-linux-arm64-release.zip /libwebrtc.zip
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends unzip; \
    unzip -q /libwebrtc.zip -d /unpacked; \
    mv /unpacked/linux-arm64-release /libwebrtc; \
    test -f /libwebrtc/lib/libwebrtc.a; \
    test -f /libwebrtc/webrtc.ninja; \
    test -d /libwebrtc/include/build/linux/debian_bullseye_arm64-sysroot/usr/include/glib-2.0

# The one for the platform being built (TARGETARCH is a global ARG, at the top
# of the file, so the stage name can use it).
FROM libwebrtc-${TARGETARCH} AS libwebrtc

# ── The call worker (rust/bins/call-worker, its own Cargo workspace) ────────
# clang 21 or later is required: libwebrtc.a is built against Chromium's
# hermetic libc++, whose headers need it (webrtc-sys's build script checks), and
# bookworm ships 14, so it comes from apt.llvm.org, whose key is checked against
# its fingerprint. glib's headers are only probed for their include paths.
#
# Like the backend's `build` stage this runs on the build machine and
# cross-compiles for the image's platform (arm64 on an amd64 runner, no
# emulation): rustc targets aarch64-unknown-linux-gnu and links with the
# aarch64 gcc, while clang compiles webrtc-sys's C++ (cc-rs passes it
# --target) against the aarch64 libc and libstdc++ headers of the Debian cross
# packages: clang gets the cross gcc's install dir, which puts
# /usr/aarch64-linux-gnu/include ahead of /usr/include (the cxx crate compiles
# its own C++ with libstdc++; webrtc-sys uses the hermetic libc++ instead). No
# --sysroot: with one, /usr/include stops being a system directory, and the
# `-I /usr/include` webrtc-sys takes from pkg-config then comes before libc++'s
# own C headers, which libc++ refuses ("tried including <wchar.h> but didn't
# find libc++'s <wchar.h> header"). The cross gcc is the linker, with the crt files
# and libc of those packages. pkg-config only
# has to find glib's headers, which are the build machine's
# (PKG_CONFIG_ALLOW_CROSS): the arm64 ones come from libwebrtc's own sysroot
# first.
FROM --platform=$BUILDPLATFORM rust:${RUST_VERSION}-slim-bookworm AS call-worker-build
ARG TARGETARCH
ARG CLANG_VERSION=21
WORKDIR /src
RUN set -eux; \
    case "$TARGETARCH" in \
      amd64) echo x86_64-unknown-linux-gnu > /rust-target ;; \
      arm64) echo aarch64-unknown-linux-gnu > /rust-target ;; \
      *) echo "unsupported TARGETARCH $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    # The libwebrtc zips and this stage's packages are built for x86_64 hosts.
    [ "$(uname -m)" = x86_64 ] \
      || { echo "the call worker is cross-built on an amd64 build machine" >&2; exit 1; }; \
    cross=; \
    if [ "$TARGETARCH" = arm64 ]; then \
      cross="g++-aarch64-linux-gnu libc6-dev-arm64-cross"; \
    fi; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates curl gnupg pkg-config libglib2.0-dev $cross; \
    curl -fsSL --retry 8 --retry-all-errors https://apt.llvm.org/llvm-snapshot.gpg.key -o /tmp/llvm.key; \
    gpg --show-keys --with-colons /tmp/llvm.key | awk -F: '$1 == "fpr" { print $10 }' | grep -qx 6084F3CF814B57C1CF12EFD515CF4D18AF4F7421; \
    gpg --dearmor -o /usr/share/keyrings/llvm.gpg /tmp/llvm.key; \
    echo "deb [signed-by=/usr/share/keyrings/llvm.gpg] http://apt.llvm.org/bookworm/ llvm-toolchain-bookworm-${CLANG_VERSION} main" > /etc/apt/sources.list.d/llvm.list; \
    # apt.llvm.org is out of reach now and then: keep trying for two minutes.
    apt-get -o Acquire::Retries=8 -o APT::Update::Error-Mode=any update; \
    apt-get -o Acquire::Retries=8 install -y --no-install-recommends "clang-${CLANG_VERSION}"; \
    ln -s "/usr/bin/clang-${CLANG_VERSION}" /usr/local/bin/clang; \
    ln -s "/usr/bin/clang++-${CLANG_VERSION}" /usr/local/bin/clang++; \
    rm -rf /var/lib/apt/lists/* /tmp/llvm.key; \
    rustup target add "$(cat /rust-target)"
COPY --from=libwebrtc /libwebrtc /libwebrtc
# The toolchain is the image's (RUST_VERSION), as rust-toolchain.toml pins it;
# copying that file would make rustup fetch the backend's wasm32 target too.
COPY rust/.cargo .cargo
COPY rust/bins/call-worker bins/call-worker
# The build script finds libwebrtc here and downloads nothing.
ENV LK_CUSTOM_WEBRTC=/libwebrtc \
    CC=clang \
    CXX=clang++ \
    CARGO_TARGET_AARCH64_UNKNOWN_LINUX_GNU_LINKER=aarch64-linux-gnu-gcc \
    AR_aarch64_unknown_linux_gnu=aarch64-linux-gnu-ar \
    CFLAGS_aarch64_unknown_linux_gnu="--gcc-install-dir=/usr/lib/gcc-cross/aarch64-linux-gnu/12" \
    CXXFLAGS_aarch64_unknown_linux_gnu="--gcc-install-dir=/usr/lib/gcc-cross/aarch64-linux-gnu/12" \
    PKG_CONFIG_ALLOW_CROSS=1
# One registry cache per target: a build for both platforms runs this step
# twice at once, and two cargos unpacking into one registry collide
# ("failed to unpack package ... File exists").
RUN --mount=type=cache,target=/usr/local/cargo/registry,id=weldsuite-call-worker-registry-${TARGETARCH} \
    --mount=type=cache,target=/src/bins/call-worker/target,id=weldsuite-call-worker-target-${TARGETARCH} \
    set -eux; \
    target="$(cat /rust-target)"; \
    cargo build --release --locked --manifest-path bins/call-worker/Cargo.toml --target "$target"; \
    cp "bins/call-worker/target/$target/release/call-worker" /call-worker; \
    # Everything the binary loads at start must be in the runtime image below
    # (glibc, libgcc and the C++ runtime): libwebrtc's own C++ library is linked
    # in, and the X11 and DRM libraries it uses for screen capture are loaded
    # only on demand. A new library here fails the build instead of the pod.
    # The arm64 binary can't run here, so both read its dynamic section
    # (DT_NEEDED) instead of asking ldd; the interpreter is the one the base
    # image has for its platform.
    case "$TARGETARCH" in \
      amd64) readelf=readelf; interp=/lib64/ld-linux-x86-64.so.2 ;; \
      arm64) readelf=aarch64-linux-gnu-readelf; interp=/lib/ld-linux-aarch64.so.1 ;; \
    esac; \
    "$readelf" -d /call-worker | sed -n 's/.*(NEEDED).*\[\(.*\)\]/\1/p' | grep -vE '^(ld-linux-(x86-64|aarch64)|lib(c|m|dl|rt|pthread|gcc_s|stdc\+\+))\.so\.[0-9]+$' | tee /unexpected-libs; \
    [ ! -s /unexpected-libs ]; \
    "$readelf" -l /call-worker | grep -F "Requesting program interpreter: $interp"

# The call worker's container (TASK-400, WeldCall's inbound calls): libwebrtc
# is linked into the binary, so glibc, libgcc and the C++ runtime that
# distroless/cc carries are all it loads at start (checked above with ldd). No
# shell, uid 65532. Configured by CALL_WORKER_SECRET, CALL_SERVER_URL,
# CALL_WORKER_ID and CALL_WORKER_ADVERTISE_URL (the Helm chart's
# config.telephony.callWorker sets them); it listens on 8090. If a call ever
# needs a library this base lacks, switch to debian:bookworm-slim here and add
# the package.
#
#   docker build -f rust/Dockerfile --target call-worker -t weldsuite-call-worker:dev .
FROM gcr.io/distroless/cc-debian12:nonroot AS call-worker
LABEL org.opencontainers.image.title="weldsuite-call-worker" \
      org.opencontainers.image.description="WeldCall's call worker: plays audio into inbound calls and collects keypresses" \
      org.opencontainers.image.source="https://github.com/weldsuite/weldsuite" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
COPY --from=call-worker-build /call-worker /usr/local/bin/call-worker
USER nonroot:nonroot
EXPOSE 8090
ENTRYPOINT ["/usr/local/bin/call-worker"]

# ── The backend ─────────────────────────────────────────────────────────────
FROM --platform=$BUILDPLATFORM rust:${RUST_VERSION}-slim-bookworm AS build
ARG TARGETARCH
WORKDIR /src
# The cross toolchain for an arm64 image built elsewhere (aws-lc compiles C).
RUN set -eux; \
    case "$TARGETARCH" in \
      amd64) echo x86_64-unknown-linux-gnu > /rust-target ;; \
      arm64) echo aarch64-unknown-linux-gnu > /rust-target ;; \
      *) echo "unsupported TARGETARCH $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    if [ "$TARGETARCH" = arm64 ] && [ "$(uname -m)" != aarch64 ]; then \
      apt-get update; \
      apt-get install -y --no-install-recommends gcc-aarch64-linux-gnu libc6-dev-arm64-cross; \
      rm -rf /var/lib/apt/lists/*; \
    fi
ENV CARGO_TARGET_AARCH64_UNKNOWN_LINUX_GNU_LINKER=aarch64-linux-gnu-gcc \
    CC_aarch64_unknown_linux_gnu=aarch64-linux-gnu-gcc \
    AR_aarch64_unknown_linux_gnu=aarch64-linux-gnu-ar
# Only what the build reads; tests and fixtures stay out of the cache key.
COPY rust/rust-toolchain.toml ./
# wasm32-wasip1: the MCP server's run_code sandbox (crates/codemode/guest).
RUN rustup target add "$(cat /rust-target)" wasm32-wasip1
COPY rust/Cargo.toml rust/Cargo.lock rust/clippy.toml ./
COPY rust/.cargo .cargo
COPY rust/catalogs catalogs
COPY rust/crates crates
COPY rust/modules modules
COPY rust/bins bins
# The journaled migrations (rust/migrations/{master,tenant}: the SQL and each
# meta/_journal.json, not the snapshots), embedded in the binary, so the image
# needs no files and no Node to migrate (crates/migrations/build.rs).
COPY rust/migrations migrations
# `release` ships. CI builds a pull request's image with `ci-image`
# (rust/Cargo.toml), which skips the slow release settings. Any profile but
# `dev`, whose output folder isn't named after it.
ARG CARGO_PROFILE=release
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/target,id=weldsuite-target-${TARGETARCH} \
    target="$(cat /rust-target)" \
 && cargo build --profile "$CARGO_PROFILE" --locked --bin weldsuite --target "$target" \
 && cp "target/$target/$CARGO_PROFILE/weldsuite" /weldsuite

# glibc + libgcc + CA certificates, no shell, uid 65532. The last stage, so
# a build without --target makes this image.
FROM gcr.io/distroless/cc-debian12:nonroot
LABEL org.opencontainers.image.title="weldsuite" \
      org.opencontainers.image.description="The WeldSuite backend and platform" \
      org.opencontainers.image.source="https://github.com/weldsuite/weldsuite" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
COPY --from=build /weldsuite /usr/local/bin/weldsuite
COPY --from=spa /spa /srv/spa
COPY --from=helpdesk-widget /helpdesk-widget /srv/helpdesk-widget
# WeldPanel's SDK bundles (the defaults of PANEL_SDK_FILE, PANEL_RECORDER_FILE
# and PANEL_VITALS_FILE).
COPY --from=panel-sdk /panel /srv/panel
# WeldPanel's geo databases and their attribution (/srv/geoip/NOTICE), the
# defaults of PANEL_GEOIP_FILE and PANEL_ASN_FILE.
COPY --from=geoip /geoip /srv/geoip
# The commit this image is built from, for `weldsuite version` and /version
# (bins/weldsuite/src/release.rs); CI passes it. Here in the last stage, not
# in `build`, so a new commit doesn't rebuild the cached backend.
ARG WELDSUITE_COMMIT=
# Serve the SPA for every path the API doesn't answer; SPA_DIR= (empty) for
# the API alone. The widget is served only on the hosts HELPDESK_WIDGET_HOSTS
# names (none by default).
ENV SPA_DIR=/srv/spa \
    HELPDESK_WIDGET_DIR=/srv/helpdesk-widget \
    WELDSUITE_COMMIT=${WELDSUITE_COMMIT}
USER nonroot:nonroot
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/weldsuite"]
CMD ["serve"]
