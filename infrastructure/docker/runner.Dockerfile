FROM node:24-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates curl && rm -rf /var/lib/apt/lists/*
RUN npm i -g @anthropic-ai/claude-code pnpm@10.34.9
WORKDIR /app
COPY .npmrc pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/contracts/package.json packages/contracts/
COPY packages/agent-adapters/package.json packages/agent-adapters/
COPY packages/mcp-server/package.json packages/mcp-server/
COPY apps/agent-runner/package.json apps/agent-runner/
RUN pnpm install --frozen-lockfile --filter @pos/agent-runner...
COPY tsconfig.base.json ./
COPY packages/contracts packages/contracts
COPY packages/agent-adapters packages/agent-adapters
COPY packages/mcp-server packages/mcp-server
COPY apps/agent-runner apps/agent-runner
RUN mkdir -p /workspaces /home/node/.claude && chown -R node:node /workspaces /home/node /app
USER node
ENV HOME=/home/node RUNNER_DEFAULT_CWD=/workspaces SERVER_URL=http://server:8787
WORKDIR /app/apps/agent-runner
CMD ["pnpm", "exec", "tsx", "src/index.ts"]
