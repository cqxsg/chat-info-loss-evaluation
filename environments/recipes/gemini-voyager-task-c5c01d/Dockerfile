FROM ghcr.io/togetherbench/multi-user-turn-codebench/pi-mono-auto-41636ae5@sha256:a5d086f913eca1c2ee1444d21393eaf9af6d216faf9705cfc0190f4be6ad1bd9 AS node-runtime

FROM ghcr.io/togetherbench/multi-user-turn-codebench/gemini-voyager-task-c5c01d@sha256:c501394ca2f0d146374e8f7641fad2a5a27623af7c166c8cbc57c9078bcf4ce9 AS dependencies
RUN --network=none cp -a --no-preserve=links /workspace/repo/node_modules /tmp/archive-dependencies

FROM ghcr.io/togetherbench/multi-user-turn-codebench/gemini-voyager-task-c5c01d@sha256:c501394ca2f0d146374e8f7641fad2a5a27623af7c166c8cbc57c9078bcf4ce9
WORKDIR /workspace/repo
RUN --network=none rm -rf /workspace/repo/node_modules
COPY --from=dependencies /tmp/archive-dependencies/ /workspace/repo/node_modules/
RUN --network=none test -z "$(find node_modules -xdev -type f -links +1 -print -quit)"
COPY --from=node-runtime /usr/bin/node /usr/local/bin/node
