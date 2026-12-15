FROM ghcr.io/togetherbench/multi-user-turn-codebench/pi-mono-auto-d8c68afc@sha256:5d2f580f6e268deaa12410e3b05e99d376823b6ae918cafe3eece2da984216d9
USER agent
WORKDIR /workspace/pi-mono
RUN --network=none export npm_config_offline=true && \
    npm run build --workspace @mariozechner/pi-tui && \
    ./node_modules/.bin/tsgo -p packages/ai/tsconfig.build.json && \
    npm run build --workspace @mariozechner/pi-agent-core && \
    npm run build --workspace @mariozechner/pi-coding-agent
