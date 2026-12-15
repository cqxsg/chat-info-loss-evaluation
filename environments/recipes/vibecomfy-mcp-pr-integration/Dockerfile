FROM ghcr.io/togetherbench/multi-user-turn-codebench/vibecomfy-mcp-pr-integration@sha256:f92869cb45f9d76ff4372da200f7175ff615016abbdcf6b774cd5d399f482f75
USER agent
WORKDIR /workspace/VibeComfy
RUN git update-index --skip-worktree CLAUDE.md && test -z "$(git status --porcelain)"
CMD ["sleep", "infinity"]
