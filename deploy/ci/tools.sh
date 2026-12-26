#!/usr/bin/env bash
# Puts Helm and kubectl on the runner's PATH, at the versions and checksums cloud.yml names.
set -euo pipefail
case "$(uname -m)" in x86_64) arch=amd64 ;; aarch64 | arm64) arch=arm64 ;; *) echo "no checksums for $(uname -m)" >&2; exit 1 ;; esac
helm_sum=HELM_SHA256_$arch kubectl_sum=KUBECTL_SHA256_$arch
dir=$(mktemp -d); bin=${1:-$HOME/.local/bin}
mkdir -p "$bin"
curl -fsSL --retry 3 -o "$dir/helm.tgz" "https://get.helm.sh/helm-$HELM_VERSION-linux-$arch.tar.gz"
curl -fsSL --retry 3 -o "$dir/kubectl" "https://dl.k8s.io/release/$KUBECTL_VERSION/bin/linux/$arch/kubectl"
printf '%s  %s\n' "${!helm_sum}" "$dir/helm.tgz" "${!kubectl_sum}" "$dir/kubectl" | sha256sum --check --strict
tar -xzf "$dir/helm.tgz" -C "$dir" "linux-$arch/helm"
install -m 0755 "$dir/linux-$arch/helm" "$dir/kubectl" "$bin/"
rm -rf "$dir"
[ -z "${GITHUB_PATH:-}" ] || echo "$bin" >> "$GITHUB_PATH"
