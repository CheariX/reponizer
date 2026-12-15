FROM mcr.microsoft.com/devcontainers/javascript-node:1-22-bookworm

RUN apt-get update \
	&& apt-get install -y --no-install-recommends bsdmainutils \
	&& rm -rf /var/lib/apt/lists/*

USER node

# A fresh named volume inherits this owner.
RUN mkdir -p /home/node/.claude

# Installed as node so the CLI can update itself.
RUN curl -fsSL https://claude.ai/install.sh | bash

ENV CLAUDE_CONFIG_DIR=/home/node/.claude
ENV PATH=/home/node/.local/bin:${PATH}:/workspaces/raycast-extension-pull-window/node_modules/.bin
