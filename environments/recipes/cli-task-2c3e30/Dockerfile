ARG BASE_IMAGE=ghcr.io/togetherbench/multi-user-turn-codebench/cli-task-2c3e30@sha256:283813bc8c4a926849054b1ddc7971154c70429d6f6b41cdf5ff2b65e310a4ad
FROM ${BASE_IMAGE}
USER root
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
# Use the pinned binaries already in PATH. Do not download or execute Go's
# configured postinstall hook when running repository tasks offline.
ENV MISE_DISABLE_TOOLS=go,golangci-lint,shellcheck,tmux \
    MISE_AUTO_INSTALL=false \
    MISE_TASK_RUN_AUTO_INSTALL=false \
    MISE_DISABLE_UPDATE_WARNING=true \
    MISE_TRUSTED_CONFIG_PATHS=/workspace/repo
USER agent
WORKDIR /workspace/repo
RUN mise --version && golangci-lint version && shellcheck --version && mise tasks ls
# Preparation-only network access populates transitive dependency-test modules
# needed by tidy. Never persist changes to the task's module files.
RUN go mod tidy && test -z "$(git status --porcelain)"
