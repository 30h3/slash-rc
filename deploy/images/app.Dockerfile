# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
# The hosted phone app: static files behind nginx, as an unprivileged user on a read-only filesystem.
# Built per domain, because the relay's address is part of the app and of its security policy. Publishing this image is
# a privileged step: whoever serves the app can read what it shows. Once it is up, tools/verify-app.mjs compares what it
# serves with a checkout. See docs/cloud/operations.md.
FROM --platform=$BUILDPLATFORM node:24.24-alpine3.25@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS build
WORKDIR /src
COPY . .
ARG APP_ORIGIN
ARG RELAY_URL
# With an account service, somebody can sign in on the phone: its address, and how, such as github.
ARG ACCOUNT_URL=
ARG SIGN_IN_BY=
# Where people write to report somebody. Without it the app has no "Report".
ARG CONTACT=
RUN test -n "$APP_ORIGIN" && test -n "$RELAY_URL" || { echo "APP_ORIGIN and RELAY_URL are required, for example https://app.example.invalid and wss://relay.example.invalid/v1"; exit 1; }
RUN node tools/build-app.mjs --relay "$RELAY_URL" --origin "$APP_ORIGIN" --account "$ACCOUNT_URL" --by "$SIGN_IN_BY" --contact "$CONTACT" --out dist/app \
 && node tools/static.mjs nginx dist/app > nginx.conf \
 && rm dist/app/_serve.json \
 && chmod -R a+rX,go-w dist/app

FROM nginx:1.30.9-alpine-slim@sha256:2192246648c6f5e77d39051cc572201eca0eb006a4bad0347eeab4768415b682
ARG REVISION=unknown
LABEL org.opencontainers.image.title="slash-rc app" \
      org.opencontainers.image.source="https://github.com/30h3/slash-rc" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.revision="$REVISION"
COPY --from=build /src/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /src/dist/app /srv/www
COPY --chmod=0555 deploy/images/policy-gate.sh /usr/local/bin/policy-gate
USER 101
EXPOSE 8080 8081
STOPSIGNAL SIGQUIT
ENTRYPOINT ["nginx", "-g", "daemon off;"]
