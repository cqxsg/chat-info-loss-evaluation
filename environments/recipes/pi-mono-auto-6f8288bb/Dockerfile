FROM ghcr.io/togetherbench/multi-user-turn-codebench/pi-mono-auto-6f8288bb@sha256:074117c856a6c4ffd2a3191b8ce2062f9ee3484440fd2c6db14cd7b0fa6fd005

USER agent
WORKDIR /workspace/pi-mono
COPY --chown=agent:agent groq-effort-lock.patch /tmp/groq-effort-lock.patch
RUN git apply /tmp/groq-effort-lock.patch && \
    npm ci --ignore-scripts --no-fund --no-audit --fetch-retries=2 --fetch-timeout=60000 && \
    git restore --source=HEAD -- package-lock.json
