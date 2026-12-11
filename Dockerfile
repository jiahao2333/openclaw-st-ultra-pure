# syntax=docker/dockerfile:1
# openclaw-st-ultra-pure — containerized portable gateway (方式 A)
#   docker compose up -d            # recommended, see DOCKER.zh-CN.md
#   docker build -t openclaw-st-ultra-pure .
ARG NODE_IMAGE=node:24-bookworm-slim
FROM ${NODE_IMAGE}

# Override to e.g. https://registry.npmmirror.com in mainland China
ARG NPM_REGISTRY=https://registry.npmjs.org
# Empty = use the verified baseline pinned in scripts/setup.mjs (VERIFIED_OPENCLAW_SPEC); or e.g. openclaw@latest
ARG OPENCLAW_SPEC=

ENV NODE_ENV=production \
    ST_BASE_DIR=/opt/st \
    OPENCLAW_HOME=/state \
    OPENCLAW_STATE_DIR=/state \
    OPENCLAW_CONFIG_PATH=/state/openclaw.json \
    OPENCLAW_DISABLE_BONJOUR=1 \
    PATH=/opt/st/app/node_modules/.bin:$PATH

WORKDIR /opt/st

# 1) Install OpenClaw into ./app exactly like setup.mjs (self-contained, version pinned by the kit itself)
COPY package.json ./
COPY scripts/setup.mjs ./scripts/setup.mjs
RUN set -eux; \
    node -e "import('./scripts/setup.mjs').then(m => m.assertSupportedNodeRuntime())"; \
    SPEC="$OPENCLAW_SPEC"; \
    if [ -z "$SPEC" ]; then \
      SPEC="$(node -e 'import("./scripts/setup.mjs").then(m => console.log(m.VERIFIED_OPENCLAW_SPEC))')"; \
    fi; \
    echo "Installing $SPEC"; \
    mkdir -p app; cd app; \
    printf '{"name":"openclaw-portable-app","private":true,"version":"1.0.0"}\n' > package.json; \
    npm install "$SPEC" --no-audit --no-fund --registry "$NPM_REGISTRY"; \
    cd ..; \
    node -e "import('./scripts/setup.mjs').then(m => m.ensureOpenClawPostinstall('/opt/st/app'))"; \
    npm cache clean --force; \
    node app/node_modules/openclaw/openclaw.mjs --version

# 2) Plugin + helper CLI (small layers, rebuilt quickly on changes)
COPY scripts/launcher.mjs ./scripts/launcher.mjs
COPY plugins/st-ultra-pure ./plugins/st-ultra-pure
COPY docker/st.mjs docker/dns-fix.mjs ./docker/
RUN set -eux; \
    chmod 755 docker/st.mjs; \
    ln -sf /opt/st/docker/st.mjs /usr/local/bin/st; \
    mkdir -p /opt/st/workspace-empty /state; \
    chown -R node:node /opt/st/workspace-empty /state

USER node
VOLUME ["/state"]
# 18789 = OpenAI-compatible gateway, 8788 = Google sign-in callback relay (only active during `st login`)
EXPOSE 18789 8788

HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:18789/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["st"]
CMD ["gateway"]
