# syntax=docker/dockerfile:1.20
#
# The WeldMerge scanner image (ADRs MERGE-007 to MERGE-009): what a scanner
# pod runs, and what `merge-vulndb` runs from (`weldsuite-scanner vulndb`).
#
# Every base is pinned by digest. Every tool is a pinned version, checked by
# sha256 and by its signature or provenance (cosign, SLSA), or built from
# source against the Go checksum database (SCALIBR has no release binaries).
# An update is a reviewed change here, with new hashes and identities, and
# the versions it records reach every scan (`weldsuite-scanner version`).
# The rule pack is built from sources at pinned commits, never a vendor's
# release zip (rules/build.sh, rules/sources.txt, THIRD_PARTY_RULES.md).
#
# The context is the repo root (rust/deploy/scanner/Dockerfile.dockerignore
# keeps it to the Rust workspace and this folder):
#
#   docker build -f rust/deploy/scanner/Dockerfile -t weldsuite-scanner:dev .
#   docker buildx build -f rust/deploy/scanner/Dockerfile --platform linux/amd64,linux/arm64 .
#
# Run like the pod (no network, read-only root, a scratch volume):
#
#   docker run --rm --network none --read-only --tmpfs /scratch:uid=1000 \
#     -e SCANNER_TOKEN_SHA256=<sha256 of the token> -p 8080:8080 weldsuite-scanner:dev
#
# Other targets: `tools` (the verified binaries), `rules` (the rule pack and
# its test files, for rules/test.sh), `scanner-bin` (the Rust binary).

ARG RUST_VERSION=1.99.1
# The tools' versions: one place, read by the stages below and written into
# the image's versions manifest. Changing one means new hashes in `fetch`.
ARG COSIGN_VERSION=v3.1.6
ARG OSV_V=v2.7.1
ARG BL_V=1.10.1
ARG OG_V=v2.1.0
ARG OG_COMMIT=68a00d2db5c33efc871c59524053887280f2cd7c
ARG TRIVY_V=0.76.2
ARG SCALIBR_V=v0.5.4

# ── The verified third-party binaries ───────────────────────────────────────
FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e AS fetch
ARG TARGETARCH
ARG COSIGN_VERSION
ARG OSV_V
ARG BL_V
ARG OG_V
ARG OG_COMMIT
ARG TRIVY_V
SHELL ["/bin/bash", "-euo", "pipefail", "-c"]
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/* && mkdir -p /out
WORKDIR /dl

RUN case "$TARGETARCH" in \
      amd64) sha=318a99ade4156a0c4113aa983b46c0a0830fa7896a096c63121ee47b610a94c6 ;; \
      arm64) sha=bbb2ebc765f483cf9fac42da8763dddc2b55b350ee12ea0c44a520a6d6d52334 ;; \
      *) echo "unsupported TARGETARCH $TARGETARCH" >&2; exit 1 ;; esac; \
    curl -fsSLo /usr/local/bin/cosign "https://github.com/sigstore/cosign/releases/download/${COSIGN_VERSION}/cosign-linux-${TARGETARCH}"; \
    echo "${sha}  /usr/local/bin/cosign" | sha256sum -c -; chmod 0755 /usr/local/bin/cosign

RUN case "$TARGETARCH" in \
      amd64) sha=946dbec729094195e88ef78e1734324a27869f03e2c6bd2f61cbc06bd5350339 ;; \
      arm64) sha=5d3b2349ede7bfec19e7a21569f18b9f7410145ad12e9584b175370669e14061 ;; esac; \
    curl -fsSLo /usr/local/bin/slsa-verifier "https://github.com/slsa-framework/slsa-verifier/releases/download/v2.7.1/slsa-verifier-linux-${TARGETARCH}"; \
    echo "${sha}  /usr/local/bin/slsa-verifier" | sha256sum -c -; chmod 0755 /usr/local/bin/slsa-verifier

# OSV-Scanner: SLSA3 provenance. Used by merge-vulndb, never by a scan.
RUN case "$TARGETARCH" in \
      amd64) sha=fb7dab19a8bd9bbe5c3189f09d4b7ee1820c9553a23bac202648a56efd2f6ee8 ;; \
      arm64) sha=983d22fbad9724514e3fcc6acc83b5fa64c5ffa6b0d9f510028f22c1b223ff81 ;; esac; \
    f=osv-scanner_linux_${TARGETARCH}; b=https://github.com/google/osv-scanner/releases/download/${OSV_V}; \
    curl -fsSL -O "$b/$f" -O "$b/multiple.intoto.jsonl"; \
    echo "${sha}  $f" | sha256sum -c -; \
    echo "7e07392792f013c036543008bb744272e384a88421a43a2b3dafa6da954589a6  multiple.intoto.jsonl" | sha256sum -c -; \
    slsa-verifier verify-artifact "$f" --provenance-path multiple.intoto.jsonl \
      --source-uri github.com/google/osv-scanner --source-tag "${OSV_V}"; \
    install -m0755 "$f" /out/osv-scanner

# Betterleaks: a cosign bundle on checksums.txt, identity pinned to the
# release workflow at the tag and its commit.
RUN case "$TARGETARCH" in \
      amd64) a=x64;   sha=c174b42d7aa60caf58c0c3e555c0e4bed01fe6b0d99a412bce777b5af4ce913e ;; \
      arm64) a=arm64; sha=62a63199f9f61a6b5e5a6f58f048493db20fbc8c770014f4d903a4d97886e1bf ;; esac; \
    t=betterleaks_${BL_V}_linux_${a}.tar.gz; b=https://github.com/betterleaks/betterleaks/releases/download/v${BL_V}; \
    curl -fsSL -O "$b/$t" -O "$b/checksums.txt" -O "$b/checksums.txt.sigstore.json"; \
    echo "8feef090f9f95bb4a44d8f25a720da99b728605872c8dd1fcd4ea15d1b92f3ce  checksums.txt" | sha256sum -c -; \
    cosign verify-blob checksums.txt --bundle checksums.txt.sigstore.json \
      --certificate-identity "https://github.com/betterleaks/betterleaks/.github/workflows/release.yml@refs/tags/v${BL_V}" \
      --certificate-oidc-issuer https://token.actions.githubusercontent.com \
      --certificate-github-workflow-sha 39d5bdcf34db54e944facac5cf6e8b03db5e2b99; \
    grep "  ${t}\$" checksums.txt | sha256sum -c -; echo "${sha}  $t" | sha256sum -c -; \
    mkdir bl && tar -xzf "$t" -C bl && install -m0755 "$(find bl -type f -name betterleaks | head -1)" /out/betterleaks

# Opengrep: a detached cosign signature whose identity is a branch ref, so
# the workflow commit is pinned too.
RUN case "$TARGETARCH" in \
      amd64) a=x86;     sha=d6a68a84c01a3d8ee933f60847decf1b4d0fd7791a26833b32b95922baf28974 ;; \
      arm64) a=aarch64; sha=3abfc87d66f208efd143a1b408d489af934cea7d9968ab1f37dca001f9886092 ;; esac; \
    f=opengrep_linux_${a}; b=https://github.com/opengrep/opengrep/releases/download/${OG_V}; \
    curl -fsSL -O "$b/$f" -O "$b/$f.sig" -O "$b/$f.cert"; \
    echo "${sha}  $f" | sha256sum -c -; \
    cosign verify-blob "$f" --certificate "$f.cert" --signature "$f.sig" \
      --certificate-identity "https://github.com/opengrep/opengrep/.github/workflows/rolling-release.yml@refs/heads/main" \
      --certificate-oidc-issuer https://token.actions.githubusercontent.com \
      --certificate-github-workflow-sha "${OG_COMMIT}"; \
    install -m0755 "$f" /out/opengrep

# Trivy (config mode only): a cosign bundle, identity pinned to the release
# workflow at the tag and its commit.
RUN case "$TARGETARCH" in \
      amd64) a=64bit; sha=bc0fc726e017b8927a62b2d3531d7a84ee01769daf5c99ed866dced54089fdbf ;; \
      arm64) a=ARM64; sha=ab9d51f86e6a5fb936f605faff6b593ac51bc378fff4d3e8b9d58358b9c367c3 ;; esac; \
    t=trivy_${TRIVY_V}_Linux-${a}.tar.gz; b=https://github.com/aquasecurity/trivy/releases/download/v${TRIVY_V}; \
    curl -fsSL -O "$b/$t" -O "$b/$t.sigstore.json"; \
    echo "${sha}  $t" | sha256sum -c -; \
    cosign verify-blob "$t" --bundle "$t.sigstore.json" \
      --certificate-identity "https://github.com/aquasecurity/trivy/.github/workflows/reusable-release.yaml@refs/tags/v${TRIVY_V}" \
      --certificate-oidc-issuer https://token.actions.githubusercontent.com \
      --certificate-github-workflow-sha 3f6334d223b52188324af3b9923b4249cd206652; \
    mkdir tv && tar -xzf "$t" -C tv && install -m0755 tv/trivy /out/trivy

# ── OSV-SCALIBR, built from source ──────────────────────────────────────────
# No release binaries: CGO off, the module's hash checked against the Go
# checksum database (GOSUMDB) and against the hash pinned here. Built on the
# build machine for the target platform.
FROM --platform=$BUILDPLATFORM golang:1.27.3-bookworm@sha256:dc0963f32053e4bc451d24d87e3892d42d01021b61f093e98eb95c0352bb84b0 AS scalibr
ARG TARGETARCH
ARG SCALIBR_V
ENV CGO_ENABLED=0 GOTOOLCHAIN=local GOPROXY=https://proxy.golang.org GOSUMDB=sum.golang.org GOFLAGS=-trimpath GOOS=linux GOARCH=${TARGETARCH}
RUN set -eux; \
    go install -ldflags="-s -w" "github.com/google/osv-scalibr/binary/scalibr@${SCALIBR_V}"; \
    test "$(cat "$(go env GOMODCACHE)/cache/download/github.com/google/osv-scalibr/@v/${SCALIBR_V}.ziphash")" = "h1:ouxds2ZmZTaHVMxh3AHQbA7kE+DfkQGR9+5aRvS7mVw="; \
    mkdir -p /out; \
    if [ -f /go/bin/scalibr ]; then cp /go/bin/scalibr /out/scalibr; else cp "/go/bin/linux_${TARGETARCH}/scalibr" /out/scalibr; fi

# ── The tools, together ─────────────────────────────────────────────────────
FROM scratch AS tools
COPY --from=fetch /out/ /
COPY --from=scalibr /out/scalibr /scalibr

# ── The rule pack ───────────────────────────────────────────────────────────
# Built from the sources in rules/sources.txt at their pinned commits (see
# rules/build.sh): GitLab's sast-rules (six top-level folders), elttam,
# 0xdea and Aikido, every rule file with its header, the ones that don't parse
# in Opengrep dropped (rules/dropped.txt). /out/rules ships; /out/rules-test
# also has each rule's own test file, for rules/test.sh in CI.
FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e AS rules
SHELL ["/bin/bash", "-euo", "pipefail", "-c"]
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git jq \
 && rm -rf /var/lib/apt/lists/*
COPY --from=tools /opengrep /usr/local/bin/opengrep
COPY rust/deploy/scanner/rules /rules-src
RUN chmod +x /rules-src/build.sh /rules-src/test.sh \
 && /rules-src/build.sh /rules-src /out

# ── The scanner binary (agent, scan, vulndb) ────────────────────────────────
FROM --platform=$BUILDPLATFORM rust:${RUST_VERSION}-slim-bookworm@sha256:f2c004e3d2d8b547e8cf7ffbc29205385f4e71d23e53e4e383065db5e9f822cd AS scanner-build
ARG TARGETARCH
WORKDIR /src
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
COPY rust/rust-toolchain.toml ./
RUN rustup target add "$(cat /rust-target)"
COPY rust/Cargo.toml rust/Cargo.lock rust/clippy.toml ./
COPY rust/.cargo .cargo
COPY rust/catalogs catalogs
COPY rust/crates crates
COPY rust/modules modules
COPY rust/bins bins
# `release` ships; CI's pull request builds pass `ci-image` (rust/Cargo.toml).
ARG CARGO_PROFILE=release
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/target,id=weldsuite-scanner-target-${TARGETARCH} \
    target="$(cat /rust-target)" \
 && cargo build --profile "$CARGO_PROFILE" --locked -p weldsuite-scanner --bin weldsuite-scanner --target "$target" \
 && cp "target/$target/$CARGO_PROFILE/weldsuite-scanner" /weldsuite-scanner

FROM scratch AS scanner-bin
COPY --from=scanner-build /weldsuite-scanner /weldsuite-scanner

# ── The image ───────────────────────────────────────────────────────────────
# glibc and nothing else (every tool is a static binary); no shell, no package
# manager. uid 1000; the root filesystem stays read-only, everything the pod
# writes goes under /scratch (SCANNER_WORK_DIR, an emptyDir).
#
# versions.json is what `weldsuite-scanner version` and the scan results'
# `scanners` read: the pinned versions above, the rule pack's id (PACK.json)
# and the image's own revision, so the server can tell the image changed.
FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e AS image-prep
ARG OSV_V
ARG BL_V
ARG OG_V
ARG TRIVY_V
ARG SCALIBR_V
ARG SCANNER_REVISION=dev
SHELL ["/bin/bash", "-euo", "pipefail", "-c"]
RUN apt-get update && apt-get install -y --no-install-recommends jq \
 && rm -rf /var/lib/apt/lists/*
RUN mkdir -p /image/scratch /image/osvdb /image/usr/local/bin /image/usr/local/share/weldsuite-scanner \
 && chown 1000:1000 /image/scratch
COPY --from=tools /osv-scanner /scalibr /betterleaks /opengrep /trivy /image/usr/local/bin/
COPY --from=scanner-bin /weldsuite-scanner /image/usr/local/bin/weldsuite-scanner
COPY --from=rules /out/rules /image/rules
COPY --from=rules /out/PACK.json /out/THIRD_PARTY_RULES.md /out/dropped.txt /image/usr/local/share/weldsuite-scanner/
RUN jq -n \
      --arg scalibr "${SCALIBR_V#v}" --arg betterleaks "$BL_V" --arg opengrep "${OG_V#v}" \
      --arg trivy "$TRIVY_V" --arg osv "${OSV_V#v}" --arg revision "$SCANNER_REVISION" \
      --arg rules "$(jq -r .id /image/usr/local/share/weldsuite-scanner/PACK.json)" \
      '{scalibr: $scalibr, betterleaks: $betterleaks, opengrep: $opengrep, trivy: $trivy, "osv-scanner": $osv, rules: $rules, image: $revision}' \
      > /image/usr/local/share/weldsuite-scanner/versions.json \
 && cat /image/usr/local/share/weldsuite-scanner/versions.json

# ── The end-to-end client (e2e/run.sh; `--target e2e-client`, never shipped) ──
# The agent's pod has no egress and the image no shell, so the test drives it
# from a second container that shares its network namespace.
FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e AS e2e-client
RUN apt-get update && apt-get install -y --no-install-recommends curl jq ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY --from=scanner-bin /weldsuite-scanner /usr/local/bin/weldsuite-scanner

FROM gcr.io/distroless/cc-debian12:nonroot@sha256:9dac0a79194e45a7da0158a9c6da57b217585af0786db3845d1f0ec1a0dd182f
LABEL org.opencontainers.image.title="weldsuite-scanner" \
      org.opencontainers.image.description="WeldMerge's security scanner: the pod agent, SCALIBR, Betterleaks, Opengrep with its rule pack, Trivy (config) and merge-vulndb's OSV-Scanner" \
      org.opencontainers.image.source="https://github.com/weldsuite/weldsuite" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
COPY --from=image-prep /image/ /
ENV HOME=/scratch \
    TMPDIR=/scratch/tmp \
    SCANNER_WORK_DIR=/scratch \
    SCANNER_RULES_DIR=/rules \
    SCANNER_VERSIONS_FILE=/usr/local/share/weldsuite-scanner/versions.json \
    OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY=/osvdb \
    TRIVY_SKIP_CHECK_UPDATE=true \
    TRIVY_SKIP_VERSION_CHECK=true \
    TRIVY_DISABLE_TELEMETRY=true \
    AGENT_PORT=8080
USER 1000:1000
WORKDIR /scratch
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/weldsuite-scanner"]
CMD ["agent"]
