# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
# The relay: Node on a base image without a shell or package manager, as an unprivileged user on a read-only filesystem.
# 8080 is the only public port (the WebSocket at /v1). 9090 answers health checks and metrics and is never routed.
FROM --platform=$BUILDPLATFORM node:26.15-alpine3.25@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS deps
WORKDIR /src
COPY relay/package.json relay/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && mkdir -p node_modules && chmod -R a+rX,go-w node_modules

FROM gcr.io/distroless/nodejs24-debian13:nonroot@sha256:5fdb66b60fd1637afb585b529db7d4a3c58df77d6deecae93e6fb918844497fe
ARG REVISION=unknown
LABEL org.opencontainers.image.title="slash-rc relay" \
      org.opencontainers.image.source="https://github.com/30h3/slash-rc" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.revision="$REVISION"
WORKDIR /app
COPY --from=deps /src/node_modules ./node_modules
COPY relay/package.json ./package.json
COPY relay/src ./src
COPY --chmod=0444 deploy/images/policy-gate.mjs ./policy-gate.mjs
ENV NODE_ENV=production
USER 65532
EXPOSE 8080 9090
CMD ["src/server.mjs"]
