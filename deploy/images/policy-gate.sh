#!/bin/sh
# Runs before nginx starts and waits until this pod can no longer open outbound connections.
#
# Kubernetes applies a network policy to a new pod a moment after the pod starts, and on a node that has just joined that
# moment can be half a minute. This closes the gap, and fails closed: where nothing enforces policies, the pod never starts.
#
# It tries addresses every pod can know, and sends them nothing: the Kubernetes API, and the kubelet on this pod's own node.
# The kubelet matters because it always listens: a network that isn't up yet can't be mistaken for a blocked one. Last, it
# tries the kubelet over IPv6 link-local, which policies on k3s don't cover: that takes a rule on the node (deploy/host).
limit=${GATE_TIMEOUT_SECONDS:-120}
api="${KUBERNETES_SERVICE_HOST:-} ${KUBERNETES_SERVICE_PORT:-443}"
gateway=$(ip route show default 2>/dev/null | awk '{ print $3; exit }')

opens() { [ -n "$1" ] && nc -z -w 1 "$1" "$2" 2>/dev/null; }
# The node's link-local address, made from its hardware address the way the kernel makes it.
link_local() {
  mac=$(awk -v g="$gateway" '$1 == g { print $4 }' /proc/net/arp 2>/dev/null)
  [ -n "$mac" ] || return 0
  old=$IFS; IFS=:; set -- $mac; IFS=$old
  printf 'fe80::%x:%x:%x:%x%%eth0' $(((0x$1 ^ 2) << 8 | 0x$2)) $((0x$3 << 8 | 0xff)) $((0xfe00 | 0x$4)) $((0x$5 << 8 | 0x$6))
}
[ -n "${api%% *}$gateway" ] || { echo "policy gate: no address to test against"; exit 1; }

start=$(date +%s)
blocked=0
told=""
while :; do
  reached=""
  opens $api && reached="the Kubernetes API"
  opens "$gateway" 10250 && reached="${reached:+$reached and }its node"
  if [ -n "$reached" ]; then blocked=0; else blocked=$((blocked + 1)); fi
  if [ "$blocked" -ge 3 ]; then
    opens "$(link_local)" 10250 || break
    reached="its node over IPv6 link-local"
  fi
  waited=$(($(date +%s) - start))
  if [ "$waited" -ge "$limit" ]; then
    echo "policy gate: after ${limit}s this pod can still reach ${reached:-something}. Not starting. See \"When a check fails\" in docs/cloud/operations.md"
    exit 1
  fi
  if [ -z "$told" ] && [ -n "$reached" ] && [ "$waited" -ge 3 ]; then told=1; echo "policy gate: waiting, because this pod can still reach $reached"; fi
  sleep 0.3
done
echo "policy gate: outbound connections are blocked"
