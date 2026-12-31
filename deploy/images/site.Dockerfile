# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
# The public site: static files behind nginx, as an unprivileged user on a read-only filesystem.
# Built per domain, because the page's own address is part of it. See deploy/images/build.sh.
FROM --platform=$BUILDPLATFORM node:26.15-alpine3.25@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build
WORKDIR /src
COPY . .
ARG SITE_ORIGIN
ARG SITE_STATE=preview
ARG SITE_APP=""
ARG SITE_CONTACT=""
RUN test -n "$SITE_ORIGIN" || { echo "SITE_ORIGIN is required, for example https://example.invalid"; exit 1; }
RUN node site/build.mjs --state "$SITE_STATE" --origin "$SITE_ORIGIN" ${SITE_APP:+--app "$SITE_APP"} ${SITE_CONTACT:+--contact "$SITE_CONTACT"} --out dist/site \
 && node tools/static.mjs nginx dist/site > nginx.conf \
 && find dist/site -maxdepth 1 -type f -name '[._]*' -delete \
 && chmod -R a+rX,go-w dist/site

FROM nginx:1.31.0-alpine-slim@sha256:241b0d0fe06250e026e7a35a008d022c9a1d3bec19442d65cc33b84d0b5dd64d
ARG REVISION=unknown
LABEL org.opencontainers.image.title="slash-rc site" \
      org.opencontainers.image.source="https://github.com/30h3/slash-rc" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.revision="$REVISION"
COPY --from=build /src/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /src/dist/site /srv/www
COPY --chmod=0555 deploy/images/policy-gate.sh /usr/local/bin/policy-gate
USER 101
EXPOSE 8080 8081
STOPSIGNAL SIGQUIT
ENTRYPOINT ["nginx", "-g", "daemon off;"]
