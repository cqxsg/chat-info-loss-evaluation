FROM ghcr.io/togetherbench/multi-user-turn-codebench/cli-task-cf32cb@sha256:d6a97466c01348c2c0618cd3f608b0890dd7ff6145d98e006d85e4e06ed46178
USER root
RUN git config --global --add safe.directory /workspace/cli
ENV GOTOOLCHAIN=local GOPROXY=off GOMAXPROCS=4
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
    MISE_DISABLE_UPDATE_WARNING=true MISE_TRUSTED_CONFIG_PATHS=/workspace/cli
WORKDIR /workspace/cli
RUN test "$(git rev-parse HEAD)" = 78bd0e3d971441869514855d57f6019b470c5028 \
    && test -z "$(git status --porcelain)" \
    && test -z "$(git status --porcelain)"
