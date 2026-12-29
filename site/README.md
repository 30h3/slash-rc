# The website

Static files: `src/` in, one folder out. The build needs Node 20 or later and nothing else.

```sh
node site/build.mjs --state preview --origin https://www.example.com --out dist/site
node tools/static.mjs serve dist/site --port 8080
```

| `--state` | What the page says about Cloud |
|---|---|
| `preview` (default) | Not available yet; a labelled simulation shows how pairing will work |
| `beta` | The real commands. Needs `--app`, the hosted app's address, `--account`, where people sign in, and `--contact`, where people write with questions. Has the terms as well, at `/terms`. Use it only after the release checks have passed |
| `off` | Nothing: Local only |

With `--contact` the site also has its privacy page, `/privacy`, which app stores ask for. It is the short version of
[`docs/privacy.md`](../docs/privacy.md): when something is kept or sent that wasn't before, change both, and the date at the page's end.

`--origin` is the site's public address, used for the canonical link, the share link and the social preview. Without it, or
with a reserved name such as `.invalid`, search engines are told to stay away. The output's `_serve.json` holds the
security headers; `tools/static.mjs` serves the folder with them and writes the same rules as an nginx configuration.

## What must stay true

- The page says what works today. It offers the AI tools and the chat apps that this version has, no more and no fewer, with the
  install lines of their own pages; a test holds the page to it.
- Graphite is the computer, near-white is the phone, and the vermilion slash is what connects them.
- The phone in the demo is the app, in its colours, shapes and words ([`DESIGN.md`](../DESIGN.md)). When the app changes, change it here too; `test/look.test.mjs`
  compares the colours. After a change to the demo or the text above it, `node site/tools/social.mjs` takes the preview picture again.
- The demo and the Cloud walkthrough are samples: they make no request, and nothing in them is a real code or number.

## Tests

```sh
npm ci --prefix site                                        # test tools only
npx --prefix site playwright install chromium webkit        # once
npm test --prefix site                                      # every state, both browsers, about half a minute
npm run vitals --prefix site                                # Web Vitals in the lab, about two minutes
```

The clipboard and the share sheet are stand-ins in the tests. Try both on a real phone before a release.

## Publishing

The page is set up for Cloudflare's static hosting at slash-rc.ai: files only, nothing that runs, and no charge on any plan.
Publish it after the release it describes is on GitHub, since its commands and links are checked against this checkout.

```sh
npm ci --prefix site/cloudflare                         # Cloudflare's tool, pinned. Needs Node 22.19 or later
npm run build --prefix site/cloudflare                  # the preview state, for https://slash-rc.ai
npm run try --prefix site/cloudflare                    # serves it on this computer with Cloudflare's own runtime
npm run check --prefix site/cloudflare                  # goes through the motions and publishes nothing
npm exec --prefix site/cloudflare -- wrangler login     # once, by whoever owns the Cloudflare account
npm run publish-site --prefix site/cloudflare           # publishes; makes the DNS record and the certificate
npm run verify --prefix site/cloudflare                 # compares every file and header served with this checkout
```

Once, in Cloudflare's dashboard for the domain: turn on **Always Use HTTPS** (SSL/TLS, Edge Certificates) and DNSSEC, and leave
Web Analytics off. The page also tells Cloudflare not to add anything to it, and its policy blocks scripts from elsewhere.

To go back one version, in `site/cloudflare`: `npm exec -- wrangler rollback`. To take it down: `… wrangler delete`.

Any web server can host the folder instead. `deploy/` has a container image for Kubernetes, which reads the same rules.

## Files made by a script

They are committed, so building the site doesn't need these tools.

- `src/fonts/*.woff2`, `src/fonts/coverage.json`, `src/images/{mark,apple-touch-icon,favicon}.*`: `uv run site/tools/assets.py`,
  from the originals in `brand/`. The fonts are renamed subsets of IBM Plex Sans and DM Mono under the SIL Open Font
  License; the site publishes the notices at `/font-licenses.txt`. The build refuses text with characters they lack.
- `src/images/social.png`: `npm run social --prefix site` photographs the real page. Run it after changing the hero, and
  look at the result.
