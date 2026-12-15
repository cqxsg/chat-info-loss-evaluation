FROM ghcr.io/togetherbench/multi-user-turn-codebench/light-protocol-implement-7adad1@sha256:083b6135f8cb9c067c0e1b1a90c2e733a2b19ec00d21a8a98069bc8c603ee692
WORKDIR /home/user/light-protocol
ENV CARGO_NET_GIT_FETCH_WITH_CLI=true CARGO_TARGET_DIR=/tmp/light-target
RUN cargo fetch --locked
RUN apt-get update && apt-get install -y --no-install-recommends clang=1:18.0-59~exp2 lld=1:18.0-59~exp2 && rm -rf /var/lib/apt/lists/*
CMD ["sleep", "infinity"]
