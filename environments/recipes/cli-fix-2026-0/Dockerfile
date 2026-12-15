FROM ghcr.io/togetherbench/multi-user-turn-codebench/cli-fix-2026-0@sha256:53aca6b4c0d40849c53eadc9a814749d3356fb5b67397a283db062c1b17c7af4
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
