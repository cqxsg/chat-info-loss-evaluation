FROM ghcr.io/togetherbench/multi-user-turn-codebench/pi-mono-auto-41636ae5@sha256:a5d086f913eca1c2ee1444d21393eaf9af6d216faf9705cfc0190f4be6ad1bd9
USER agent
WORKDIR /workspace/pi-mono
RUN --network=none export npm_config_offline=true && \
    npm run build --workspace @mariozechner/pi-tui && \
    ./node_modules/.bin/tsgo -p packages/ai/tsconfig.build.json && \
    npm run build --workspace @mariozechner/pi-agent-core && \
    npm run build --workspace @mariozechner/pi-coding-agent
