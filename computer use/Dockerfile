# Employer Verification — agent, UI and a real Chrome in one image.
#
# Debian's own Chromium is used rather than Puppeteer's download. The download
# is ~346 MB, is built for glibc versions that do not always match the base
# image, and would have to be re-fetched on every rebuild; the distro package
# is smaller, cached by apt, and patched by Debian.
FROM node:22-bookworm-slim

# ── system packages ──────────────────────────────────────────────────────────
# chromium         the browser the agent drives
# fonts-*          without these, African and CJK pages render as boxes — which
#                  silently ruins the screenshot as evidence, the one thing
#                  this system exists to produce
# xvfb/x11vnc/     the virtual display and the viewer behind it, so a person
#   novnc          who logs in can watch Chrome. Only started when
#                  RESEARCH_DISPLAY is set; a headless backfill pays nothing.
# openbox          a window manager, so Chrome gets a titlebar and can be
#                  resized instead of appearing as a bare rectangle
# ca-certificates  TLS to the ASU gateway and to every site researched
RUN apt-get update && apt-get install -y --no-install-recommends \
      chromium \
      ca-certificates \
      fonts-liberation fonts-noto-core fonts-noto-color-emoji fonts-noto-cjk \
      xvfb x11vnc novnc websockify openbox \
      dumb-init \
  && rm -rf /var/lib/apt/lists/*

# ── application ──────────────────────────────────────────────────────────────
WORKDIR /app

# Dependencies first, so a source-only change does not reinstall them.
#
# `npm ci` and not `npm install`: ci installs exactly the locked tree and fails
# if the lockfile and package.json disagree. An image that silently resolves a
# new minor version at build time is an image whose behaviour cannot be
# reproduced from the commit it claims to be built from.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY . .

# Puppeteer must not try to download its own Chrome at install or run time.
ENV PUPPETEER_SKIP_DOWNLOAD=1 \
    PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=1 \
    RESEARCH_BROWSER_EXECUTABLE=/usr/bin/chromium \
    RESEARCH_IN_CONTAINER=1 \
    NODE_ENV=production \
    PORT=3001 \
    RESEARCH_BIND=0.0.0.0

# ── user ─────────────────────────────────────────────────────────────────────
# The `node` user ships with the base image. Running Chrome as root is both a
# real risk — it renders untrusted third-party pages — and refused by Chrome
# itself without extra flags.
RUN mkdir -p /home/node/.cache /app/.runtime \
  && chown -R node:node /home/node /app/.runtime
USER node

EXPOSE 3001 6080

# dumb-init reaps the zombie processes Chrome leaves behind. Without an init,
# a long backfill accumulates defunct renderers until the PID table fills.
ENTRYPOINT ["/usr/bin/dumb-init", "--", "/app/docker-entrypoint.sh"]
CMD ["node", "--import", "tsx", "/app/web/server.ts"]
