# The optional HTTPS front for Kainow (compose profile `proxy`, review M11): Caddy with the rate-limit module.
# Versions are pinned: change them deliberately. Caddy fetches and renews the HTTPS certificate itself.
FROM caddy:2.11.9-builder AS build
# Caddy 2.11.9 names older copies of these two libraries, with known weaknesses; drop a line once Caddy itself names a fixed one.
RUN xcaddy build v2.11.9 --with github.com/mholt/caddy-ratelimit@5625512f24f6f59d6f64fb3aafe5eecff0b286db \
  --replace golang.org/x/net=golang.org/x/net@v0.65.0 \
  --replace github.com/klauspost/compress=github.com/klauspost/compress@v1.20.5

FROM caddy:2.11.9-alpine
# Alpine's own security fixes since that image was made.
RUN apk upgrade --no-cache
COPY --from=build /usr/bin/caddy /usr/bin/caddy
COPY Caddyfile /etc/caddy/Caddyfile
