# The Bot Server's image (docs/vps.md): the release tarball (scripts/pack.mjs), installed as a
# computer installs it. The build context is the repository's root:
#   docker build -f apps/bot/Dockerfile .
# Dockerfile.dockerignore beside this file is this image's ignore file.

# The tarball holds no binaries: it is made once, on the builder's own platform.
FROM --platform=$BUILDPLATFORM node:24-alpine AS pack
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages packages
COPY apps/bot apps/bot
RUN pnpm install --frozen-lockfile --filter "@wizards-bot/server..." --filter "@wizards-bot/web..."
RUN node apps/bot/scripts/pack.mjs && mkdir /home-package \
  && tar -xzf apps/bot/dist/wizards-bot-*.tgz -C /home-package --strip-components=1

FROM node:24-alpine
WORKDIR /app
COPY --from=pack /home-package ./
RUN npm ci --omit=dev --no-audit --no-fund
RUN printf '#!/bin/sh\nexec node /app/apps/home/src/cli.ts "$@"\n' > /usr/local/bin/wizards-bot && chmod +x /usr/local/bin/wizards-bot
ENV WIZARDS_BOT_DATA=/data WIZARDS_BOT_FILES=/files WIZARDS_BOT_PORT=4747 WIZARDS_BOT_SUBSCRIPTIONS=""
VOLUME /data /files
EXPOSE 4747
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:4747/health || exit 1
CMD ["wizards-bot", "start"]
