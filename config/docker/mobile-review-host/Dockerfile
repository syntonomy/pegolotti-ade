# syntax=docker/dockerfile:1
ARG BUILD_BASE=pegolotti-review-build-base:node24.22.1-pnpm12.14.0
FROM ${BUILD_BASE} AS build
ARG SOURCE_COMMIT
ARG SOURCE_TREE
ARG TARGETARCH
ENV CI=true PEGOLOTTI_DISTRIBUTION=direct ORCA_BACKGROUND_LAUNCH=1
WORKDIR /workspace
COPY source/ ./
RUN test "$(node --version)" = v24.22.1 \
 && test "$(pnpm --version)" = 12.14.0 \
 && test "$(git rev-parse HEAD)" = "$SOURCE_COMMIT" \
 && test "$(git rev-parse 'HEAD^{tree}')" = "$SOURCE_TREE" \
 && test -z "$(git status --porcelain --untracked-files=all)"
RUN pnpm install --frozen-lockfile
RUN pnpm --dir mobile install --frozen-lockfile
RUN pnpm run build:desktop:assets
RUN pnpm run ensure:electron-runtime
RUN case "$TARGETARCH" in arm64) cpu=arm64;; amd64) cpu=x64;; *) exit 64;; esac \
 && test "$(node -p process.arch)" = "$cpu" \
 && node config/scripts/native-build/posix/build-provider-exec.mjs \
 --target "linux-${cpu}-glibc" --host-compiler \
 && helper="native/provider-exec/.build/linux-${cpu}-glibc/orca-provider-exec" \
 && node -e "require('./config/scripts/native-build/linux/verify-linux-glibc-floor.cjs').verifyLinuxGlibcFloor(process.argv[1], { targetArch: process.argv[2] })" \
 "native/provider-exec/.build/linux-${cpu}-glibc" "$cpu" \
 && readelf -l "$helper" > /tmp/review-provider-exec.elf \
 && if grep -q INTERP /tmp/review-provider-exec.elf; then exit 1; fi \
 && install -Dm0755 "$helper" "/opt/review-provider-exec/linux-${cpu}/orca-provider-exec" \
 && sha256sum "$helper" \
 && rm /tmp/review-provider-exec.elf
RUN pnpm exec esbuild config/scripts/mobile-review-access/mobile-review-broker.mjs \
 --bundle --platform=node --format=esm --outfile=out/review-broker.mjs \
 --banner:js="import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);"
# Official Codex package metadata/digests checked from rust-v0.173.0 on 2026-12-06; no account material.
RUN case "$TARGETARCH" in \
 arm64) cpu=aarch64; sha=607daed39194a57a0ce487e8dd201004c7648e2a07e7bda7d03a275f03e1a24c;; \
 amd64) cpu=x86_64; sha=9ea3669c8878de6578d8ad86653362d9f06b2bc285247a15857a7f845ce13dec;; \
 *) exit 64;; esac \
 && curl --fail --location --retry 3 --connect-timeout 30 \
 "https://github.com/openai/codex/releases/download/rust-v0.173.0/codex-package-${cpu}-unknown-linux-musl.tar.gz" -o /tmp/codex.tar.gz \
 && printf '%s  %s\n' "$sha" /tmp/codex.tar.gz | sha256sum --check --strict \
 && mkdir -p /opt/codex \
 && tar -xzf /tmp/codex.tar.gz -C /opt/codex \
 && test -x /opt/codex/bin/codex \
 && test -x /opt/codex/bin/codex-code-mode-host \
 && test -x /opt/codex/codex-path/rg \
 && test -x /opt/codex/codex-resources/bwrap \
 && /opt/codex/bin/codex --version | grep -Fx 'codex-cli 0.173.0' \
 && rm /tmp/codex.tar.gz
RUN test "$(git rev-parse HEAD)" = "$SOURCE_COMMIT" \
 && test "$(git rev-parse 'HEAD^{tree}')" = "$SOURCE_TREE" \
 && test -z "$(git status --porcelain --untracked-files=all)" \
 && printf '{"sourceCommit":"%s","sourceTree":"%s","channel":"direct","node":"24.22.1","pnpm":"12.14.0","codex":"0.173.0"}\n' "$SOURCE_COMMIT" "$SOURCE_TREE" > out/review-build-provenance.json

FROM ${BUILD_BASE} AS runtime
ARG SOURCE_COMMIT
ARG SOURCE_TREE
LABEL org.opencontainers.image.title="Pegolotti isolated mobile review host" \
 org.opencontainers.image.revision=$SOURCE_COMMIT \
 org.opencontainers.image.source-tree=$SOURCE_TREE
RUN apt-get update \
 && apt-get install -y --no-install-recommends dbus-x11 xvfb xauth procps util-linux \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd --gid 10001 review \
 && useradd --uid 10001 --gid 10001 --home-dir /state/home --no-create-home --shell /bin/sh review \
 && mkdir -p /state/home/.config /state/home/.cache /state/profile/account /state/workspaces /state/config \
 && chown -R 10001:10001 /state \
 && chmod 0700 /state /state/home /state/profile /state/profile/account /state/workspaces /state/config
WORKDIR /opt/pegolotti
COPY --from=build /workspace/out/ ./out/
COPY --from=build /workspace/node_modules/ ./node_modules/
COPY --from=build /workspace/src/packages/ ./src/packages/
COPY --from=build /workspace/resources/ ./resources/
COPY --from=build /workspace/package.json ./package.json
COPY --from=build /opt/codex/ /opt/codex/
COPY --from=build /opt/review-provider-exec/ ./native/provider-exec/.build/
COPY entrypoint.mjs ./review-entrypoint.mjs
RUN test -x /opt/pegolotti/node_modules/electron/dist/electron \
 && test -x "/opt/pegolotti/native/provider-exec/.build/linux-$(node -p process.arch)/orca-provider-exec" \
 && chmod 0755 "/opt/pegolotti/node_modules/agent-browser/bin/agent-browser-linux-$(node -p process.arch)" \
 && chown root:root /opt/pegolotti/node_modules/electron/dist/chrome-sandbox \
 && chmod -R a-w /opt/pegolotti /opt/codex \
 && chmod 4755 /opt/pegolotti/node_modules/electron/dist/chrome-sandbox
ENV NODE_ENV=production PEGOLOTTI_DISTRIBUTION=direct ORCA_BACKGROUND_LAUNCH=1 \
 ORCA_SERVE_RUNTIME=electron ORCA_APP_EXECUTABLE=/opt/pegolotti/node_modules/electron/dist/electron \
 ORCA_DEV_USER_DATA_PATH=/state/profile ORCA_E2E_HEADLESS=1 \
 ORCA_USER_DATA=/state/profile ORCA_USER_DATA_PATH=/state/profile \
 HOME=/state/home CODEX_HOME=/state/profile/account \
 XDG_CONFIG_HOME=/state/home/.config XDG_CACHE_HOME=/state/home/.cache \
 PATH=/opt/codex/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
USER 10001:10001
VOLUME ["/state"]
EXPOSE 6769
ENTRYPOINT ["node", "/opt/pegolotti/review-entrypoint.mjs"]
