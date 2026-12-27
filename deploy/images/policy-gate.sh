#!/bin/sh
# Runs before nginx starts and waits until this pod can no longer open outbound connections.
#
# Kubernetes applies a network policy to a new pod a moment after the pod starts, and on a node that has just joined that
# moment can be half a minute. This closes the gap, and fails closed: where nothing enforces policies, the pod never starts.
#
# It tries addresses every pod can know, and sends them nothing: the Kubernetes API, and the kubelet on this pod's own node.
# The kubelet matters because it always listens: a network that isn't up yet can't be mistaken for a blocked one.
#
# Policies on k3s don't cover IPv6 link-local: that takes a rule on the node (deploy/host). With GATE_HOST_RULE=true this waits
# until that rule answers. Otherwise it tries the kubelet on the link-local address the node should have, and wants five seconds
# of silence: right after a boot the node's new pod bridge doesn't answer there for a second or two.
limit=${GATE_TIMEOUT_SECONDS:-120}
api="${KUBERNETES_SERVICE_HOST:-} ${KUBERNETES_SERVICE_PORT:-443}"
gateway=$(ip route show default 2>/dev/null | awk '{ print $3; exit }')

opens() { [ -n "$1" ] && nc -z -w 1 "$1" "$2" 2>/dev/null; }
# An answer that comes before connect() is done gets lost, and the kernel asks again after a second. So this waits longer.
answers() { [ -n "$gateway" ] && case $(nc -v -z -w 3 "$gateway" 9 2>&1) in *"Protocol not available"*) ;; *) false ;; esac; }
# The node's link-local address, made from its hardware address the way the kernel makes it. Now and then a bridge has another
# one, when several pods were the first on it together. That's why the host rule answers for itself.
link_local() {
  mac=$(awk -v g="$gateway" '$1 == g { print $4 }' /proc/net/arp 2>/dev/null)
  [ -n "$mac" ] || return 0
  old=$IFS; IFS=:; set -- $mac; IFS=$old
  printf 'fe80::%x:%x:%x:%x%%eth0' $(((0x$1 ^ 2) << 8 | 0x$2)) $((0x$3 << 8 | 0xff)) $((0xfe00 | 0x$4)) $((0x$5 << 8 | 0x$6))
}
[ -n "${api%% *}$gateway" ] || { echo "policy gate: no address to test against"; exit 1; }

[ "${GATE_HOST_RULE:-}" = true ] && rule=missing || rule=none
start=$(date +%s)
blocked=0
silent_since=""
told=""
while :; do
  # First of all, because a node sends a pod only about one such answer a second, and a policy's refusals count as well.
  if [ $rule = missing ] && answers; then rule=there; fi
  reached=""
  why=""
  opens $api && reached="the Kubernetes API"
  opens "$gateway" 10250 && reached="${reached:+$reached and }its node"
  if [ -n "$reached" ]; then
    blocked=0
    why="this pod can still reach $reached"
  else
    blocked=$((blocked + 1))
    [ $rule != missing ] || why="its node doesn't have the host rule"
  fi
  if [ "$blocked" -ge 3 ]; then
    [ $rule != there ] || break
    if [ $rule = none ]; then
      : "${silent_since:=$(date +%s)}"
      if opens "$(link_local)" 10250; then why="this pod can still reach its node over IPv6 link-local"
      elif [ $(($(date +%s) - silent_since)) -ge 6 ]; then break; fi # 6, because whole seconds can be nearly one too many
    fi
  fi
  [ -z "$why" ] || silent_since=""
  waited=$(($(date +%s) - start))
  if [ "$waited" -ge "$limit" ]; then
    echo "policy gate: after ${limit}s ${why:-it isn't certain yet that this pod is cut off}. Not starting. See \"When a check fails\" in docs/cloud/operations.md"
    exit 1
  fi
  if [ -z "$told" ] && [ -n "$why" ] && [ "$waited" -ge 3 ]; then told=1; echo "policy gate: waiting, because $why"; fi
  sleep 0.3
done
echo "policy gate: outbound connections are blocked"
