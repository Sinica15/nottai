# Claudexor engine (multi-harness control plane). Pinned release + SHA-256; runs as the non-root `node` user.
FROM node:24-bookworm-slim
ARG CLAUDEXOR_VERSION=6.6.4
ARG CLAUDEXOR_SHA256=1b88c97349be3f8ff9fce42e0281047f18ece494f467e5b492fcf0e920320ac1
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates curl bubblewrap tini \
    && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL -o /tmp/rt.tgz "https://github.com/razzant/claudexor/releases/download/v${CLAUDEXOR_VERSION}/claudexor-runtime-${CLAUDEXOR_VERSION}.tar.gz" \
    && echo "${CLAUDEXOR_SHA256}  /tmp/rt.tgz" | sha256sum -c - \
    && mkdir -p /opt/claudexor && tar -xzf /tmp/rt.tgz -C /opt/claudexor && rm /tmp/rt.tgz \
    && node /opt/claudexor/claudexord.bundle.cjs --probe | grep -q "\"version\":\"${CLAUDEXOR_VERSION}\""
COPY infrastructure/engine/gateway.mjs /opt/gateway/gateway.mjs
# `claudexor` CLI wrapper for operator actions (harness install, auth login, doctor): docker compose exec agent-engine claudexor ...
RUN printf '#!/bin/sh\nexec node /opt/claudexor/claudexor.bundle.cjs "$@"\n' > /usr/local/bin/claudexor && chmod +x /usr/local/bin/claudexor \
    && mkdir -p /home/node /workspaces && chown -R node:node /home/node /workspaces
USER node
ENV HOME=/home/node CLAUDEXOR_CONFIG_DIR=/home/node/.claudexor/v3 CLAUDEXOR_CONTROL_PORT=7799 GATEWAY_PORT=7800 \
    PATH=/home/node/.local/bin:/home/node/.claude/local:/usr/local/bin:/usr/bin:/bin
WORKDIR /workspaces
HEALTHCHECK --interval=15s --timeout=4s --start-period=20s --retries=4 CMD node -e "fetch('http://127.0.0.1:7800/gateway/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
STOPSIGNAL SIGTERM
ENTRYPOINT ["tini", "-s", "--"]
CMD ["node", "/opt/gateway/gateway.mjs"]
