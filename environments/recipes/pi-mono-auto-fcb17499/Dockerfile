FROM ghcr.io/togetherbench/multi-user-turn-codebench/pi-mono-auto-fcb17499@sha256:2744d38a2f4804ce42f070348dce8ffd1c09c6cc26c3aae6bf356e20efda80a6
USER agent
WORKDIR /workspace/pi-mono
RUN --network=none export npm_config_offline=true && \
    npm run build --workspace @mariozechner/pi-tui && \
    ./node_modules/.bin/tsgo -p packages/ai/tsconfig.build.json && \
    npm run build --workspace @mariozechner/pi-agent-core && \
    npm run build --workspace @mariozechner/pi-coding-agent
COPY --chmod=0444 pr791.json pr791.diff /workspace/
