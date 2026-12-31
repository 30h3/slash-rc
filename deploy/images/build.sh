#!/usr/bin/env bash
# Builds the container images. Loads them into the local Docker by default; pushes only when told to, twice.
#
#   deploy/images/build.sh relay
#   deploy/images/build.sh site --origin https://example.invalid [--state preview|beta|off] [--app https://app.… --contact name@…]
#   deploy/images/build.sh app  --origin https://app.example.invalid --relay-url wss://relay.example.invalid/v1 [--account https://account.example.invalid --by github [--contact name@…]]
#   deploy/images/build.sh hub
#
#   --platform linux/arm64[,linux/amd64]   default linux/arm64; more than one platform needs --push or --oci
#   --name NAME                            image name, default slash-rc-<which>
#   --tag TAG                              default: the git commit
#   --oci DIR                              write an OCI archive there instead of loading
#   --push --registry REGISTRY/OWNER       publish. This is a release step: it needs the owner's go-ahead.
#
# After a push it prints the digest to put in the chart's values: the chart takes digests, not tags.
#
# With trivy on this machine, a serious hole that has a fix stops the build before anything is published or written. With
# syft, dist/images gets a list of what is inside.
set -euo pipefail
cd "$(dirname "$0")/../.."

which=${1:-}; [ $# -gt 0 ] && shift
platform=linux/arm64 name="" tag="" oci="" push=0 registry="" origin="" relay_url="" account="" by="" state=preview site_app="" contact=""
while [ $# -gt 0 ]; do
  case "$1" in
    --platform) platform=$2; shift 2 ;;
    --name) name=$2; shift 2 ;;
    --tag) tag=$2; shift 2 ;;
    --oci) oci=$2; shift 2 ;;
    --push) push=1; shift ;;
    --registry) registry=${2%/}; shift 2 ;;
    --origin) origin=$2; shift 2 ;;
    --relay-url) relay_url=$2; shift 2 ;;
    --account) account=$2; shift 2 ;;
    --by) by=$2; shift 2 ;;
    --state) state=$2; shift 2 ;;
    --app) site_app=$2; shift 2 ;;
    --contact) contact=$2; shift 2 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done
case "$which" in relay | site | app | hub) ;; *) sed -n '2,21p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;; esac
case "$which" in
  site) [ -n "$origin" ] || { echo "site needs --origin https://…" >&2; exit 2; } ;;
  app) [ -n "$origin" ] && [ -n "$relay_url" ] || { echo "app needs --origin https://… and --relay-url wss://…/v1" >&2; exit 2; } ;;
esac
multi=0; case "$platform" in *,*) multi=1 ;; esac
if [ "$push" = 1 ] && [ -z "$registry" ]; then echo "--push needs --registry, for example ghcr.io/OWNER" >&2; exit 2; fi
if [ "$multi" = 1 ] && [ "$push" = 0 ] && [ -z "$oci" ]; then echo "more than one platform needs --oci DIR or --push" >&2; exit 2; fi

revision=$(git rev-parse --short=12 HEAD 2>/dev/null || echo unknown)
from=("$which" web tools package.json deploy/images); [ "$which" != hub ] || from+=(lib relay/src)
[ -z "$(git status --porcelain -- "${from[@]}" 2>/dev/null)" ] || revision="$revision-dirty"
if [ "$push" = 1 ] && [ "${revision%-dirty}" != "$revision" ]; then echo "refusing to publish an image from uncommitted files" >&2; exit 1; fi
tag=${tag:-$revision}
ref=${name:-slash-rc-$which}:$tag
[ -n "$registry" ] && ref=$registry/$ref
export SOURCE_DATE_EPOCH=${SOURCE_DATE_EPOCH:-$(git log -1 --format=%ct 2>/dev/null || echo 0)}

mkdir -p dist/images
meta=dist/images/$which.json
args=(buildx build --file "deploy/images/$which.Dockerfile" --tag "$ref" --build-arg "REVISION=$revision")
case "$which" in
  site) args+=(--build-arg "SITE_ORIGIN=$origin" --build-arg "SITE_STATE=$state" --build-arg "SITE_APP=$site_app" --build-arg "SITE_CONTACT=$contact") ;;
  app) args+=(--build-arg "APP_ORIGIN=$origin" --build-arg "RELAY_URL=$relay_url" --build-arg "ACCOUNT_URL=$account" --build-arg "SIGN_IN_BY=$by" --build-arg "CONTACT=$contact") ;;
esac

# Looks at one image: what to call it, how syft finds it, and trivy's arguments for it.
examine() {
  local as=$1 found=$2; shift 2
  if command -v syft >/dev/null 2>&1; then syft -q "$found" -o "spdx-json=dist/images/$as.spdx.json" && echo "what is inside: dist/images/$as.spdx.json"; fi
  if ! command -v trivy >/dev/null 2>&1; then echo "$as wasn't scanned: trivy isn't on this machine"
  elif ! trivy image --quiet --severity HIGH,CRITICAL --ignore-unfixed --exit-code 1 "$@"; then echo "$as has holes that a newer base image or package closes. Nothing was published." >&2; exit 1; fi
}
# Before anything leaves: each platform into a folder of its own, because trivy only looks at the first image in a folder. The
# real build then takes the same layers from the builder's cache.
if [ "$push" = 1 ] || [ -n "$oci" ]; then
  for one in ${platform//,/ }; do
    as=$which-${one//\//-}
    rm -rf dist/images/scan
    docker "${args[@]}" --platform "$one" --provenance false --output "type=oci,dest=dist/images/scan,tar=false,rewrite-timestamp=true" .
    examine "$as" "oci-dir:dist/images/scan" --input dist/images/scan
  done
  rm -rf dist/images/scan
fi

args+=(--platform "$platform" --metadata-file "$meta")
if [ "$push" = 1 ]; then args+=(--provenance mode=max --output "type=registry,rewrite-timestamp=true")
elif [ -n "$oci" ]; then mkdir -p "$oci"; args+=(--provenance false --output "type=oci,dest=$oci/slash-rc-$which.tar,rewrite-timestamp=true")
else args+=(--provenance false --load); fi

docker "${args[@]}" .
digest=$(sed -n 's/.*"containerimage.digest": *"\(sha256:[0-9a-f]*\)".*/\1/p' "$meta" | head -1)
echo
echo "built $ref ($platform)"
if [ "$push" = 1 ]; then
  [ "$which" != hub ] || { echo "${ref%:*}@$digest"; exit; }
  echo "values:"
  echo "  $which.image.repository: ${ref%:*}"
  echo "  $which.image.digest: $digest"
elif [ -n "$oci" ]; then echo "archive: $oci/slash-rc-$which.tar  $digest"
else echo "loaded into the local Docker only; nothing was published"; examine "$which" "$ref" "$ref"; fi
