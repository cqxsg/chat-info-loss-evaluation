FROM ghcr.io/togetherbench/multi-user-turn-codebench/cli-fix-2026-0@sha256:53aca6b4c0d40849c53eadc9a814749d3356fb5b67397a283db062c1b17c7af4 AS swttools
USER root
# The published image stores its dependency cache inside the task workspace.
RUN mv /workspace/repo/.go /opt/swt-go \
    && git config --global --add safe.directory /workspace/repo
ENV GOPATH=/opt/swt-go GOMODCACHE=/opt/swt-go/pkg/mod GOTOOLCHAIN=local GOPROXY=off
COPY mise-v2026.10.25-linux-x64.tar.xz golangci-lint-2.10.1-linux-amd64.tar.gz shellcheck-v0.11.0.linux.x86_64.tar.xz golangci-v2.10.1.jsonschema.json golangci-lint-offline.sh /tmp/dsh-tools/
RUN cd /tmp/dsh-tools \
    && tar -xf mise-v2026.10.25-linux-x64.tar.xz \
    && tar -xf golangci-lint-2.10.1-linux-amd64.tar.gz \
    && tar -xf shellcheck-v0.11.0.linux.x86_64.tar.xz \
    && install -m 0755 mise/bin/mise /usr/local/bin/mise \
    && mkdir -p /usr/local/libexec /usr/local/share/golangci-lint \
    && install -m 0755 golangci-lint-2.10.1-linux-amd64/golangci-lint /usr/local/libexec/golangci-lint \
    && install -m 0755 golangci-lint-offline.sh /usr/local/bin/golangci-lint \
    && install -m 0644 golangci-v2.10.1.jsonschema.json /usr/local/share/golangci-lint/schema.json \
    && install -m 0755 shellcheck-v0.11.0/shellcheck /usr/local/bin/shellcheck \
    && rm -rf /tmp/dsh-tools
ENV MISE_DISABLE_TOOLS=go,golangci-lint,shellcheck,tmux \
    MISE_AUTO_INSTALL=false MISE_TASK_RUN_AUTO_INSTALL=false \
    MISE_DISABLE_UPDATE_WARNING=true MISE_TRUSTED_CONFIG_PATHS=/workspace/repo
WORKDIR /workspace/repo
RUN test "$(git rev-parse HEAD)" = 7cd5dfae6435f16aa21360f7a4880e8508b73a24 \
    && test -z "$(git status --porcelain)" \
    && go build ./cmd/entire/cli/strategy/... \
    && go test ./cmd/entire/cli/strategy/... \
    && test -z "$(git status --porcelain)"

# Local recall experiment environment; the original GHCR layers were unavailable.
# Node/npm archives are validated against npm registry integrity before building.
FROM swttools
USER root
ENV BASH_ENV="" ENV=""
COPY node.tgz npm.tgz /tmp/swt-assets/
RUN mkdir -p /tmp/swt-node /usr/local/lib/node_modules/npm && \
    tar -xzf /tmp/swt-assets/node.tgz -C /tmp/swt-node --strip-components=1 && \
    install /tmp/swt-node/bin/node /usr/local/bin/node && \
    tar -xzf /tmp/swt-assets/npm.tgz -C /usr/local/lib/node_modules/npm --strip-components=1 && \
    ln -s /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm && \
    ln -s /usr/local/lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx && \
    rm -rf /tmp/swt-node /tmp/swt-assets && node --version && npm --version
# The task's build and verifier use lockfile-local tsgo/vitest, not global Bun/tsx.
# The inherited task repository is removed only inside this disposable build.
RUN rm -rf /workspace/repo && git init /workspace/pi-mono && \
    cd /workspace/pi-mono && \
    git remote add origin https://github.com/badlogic/pi-mono.git && \
    git fetch --depth=1 origin 961d3aacbc9ac5145ac40448960582e3f44d7c4a && \
    GIT_COMMITTER_DATE='@1793979569 +0000' git checkout --detach FETCH_HEAD && git remote remove origin && \
    rm -f .git/FETCH_HEAD && \
    test "$(git rev-parse HEAD)" = 961d3aacbc9ac5145ac40448960582e3f44d7c4a && \
    test -z "$(git status --porcelain)"
RUN cd /workspace/pi-mono && \
    HTTPS_PROXY= HTTP_PROXY= https_proxy= http_proxy= npm ci --ignore-scripts --no-audit --no-fund --fetch-retries=2 --fetch-timeout=60000 && \
    test -z "$(git status --porcelain)" && \
    chown -R agent:agent /workspace/pi-mono
COPY issue_1280.md /workspace/issue_1280.md
RUN chown agent:agent /workspace/issue_1280.md
COPY ripgrep.tgz fd.tgz /tmp/swt-search-assets/
RUN mkdir -p /tmp/swt-rg /tmp/swt-fd && \
    tar -xzf /tmp/swt-search-assets/ripgrep.tgz -C /tmp/swt-rg --strip-components=1 && \
    tar -xzf /tmp/swt-search-assets/fd.tgz -C /tmp/swt-fd --strip-components=1 && \
    install /tmp/swt-rg/rg /usr/local/bin/rg && \
    install /tmp/swt-fd/fd /usr/local/bin/fd && \
    rm -rf /tmp/swt-rg /tmp/swt-fd /tmp/swt-search-assets && \
    rg --version && fd --version
ENV npm_config_offline=true
ENV BASH_ENV=/usr/local/bin/seal-dns.sh ENV=/usr/local/bin/seal-dns.sh
USER agent
WORKDIR /workspace/pi-mono

RUN --network=none --mount=type=bind,source=installed-npm.json,target=/tmp/installed-npm.json --mount=type=bind,source=restore-npm-selection.py,target=/tmp/restore-npm-selection.py python3 /tmp/restore-npm-selection.py /tmp/installed-npm.json
