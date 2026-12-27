# The hub: one chat bot for a whole company. It needs a folder that stays (HUB_STATE), and says at the start what else is missing.
# There is nothing to install or build, so this needs no BuildKit, and what comes out is the same for every kind of processor.
FROM gcr.io/distroless/nodejs24-debian13:nonroot@sha256:5fdb66b60fd1637afb585b529db7d4a3c58df77d6deecae93e6fb918844497fe

ARG REVISION=unknown
LABEL org.opencontainers.image.title="slash-rc hub" \
      org.opencontainers.image.source="https://github.com/30h3/slash-rc" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.revision="$REVISION"

ENV NODE_ENV=production
WORKDIR /srv
COPY package.json ./
COPY hub/src hub/src
COPY hub/vendor hub/vendor
COPY relay/src/limits.mjs relay/src/
COPY lib lib
COPY web web
USER 65532
EXPOSE 8080
CMD ["hub/src/main.mjs"]
