#!/usr/bin/env bash
# Cuts hosted access in one command. Local mode doesn't go through any of this and keeps working.
#
#   deploy/disable-hosted.sh --context CLUSTER            says what it would do
#   deploy/disable-hosted.sh --context CLUSTER --yes      does it
#
#   --site            take the public page down too (by default it stays: it's a static page)
#   --kubeconfig FILE, --site-namespace, --app-namespace, --relay-namespace NAME   if yours aren't the defaults
#
# The relay is stopped first, because removing a route doesn't end the WebSockets that are already open. Then the routes
# go, and it waits until nothing is left that could answer. Policies and namespaces stay. Nothing is deleted that Helm
# can't bring back.
set -euo pipefail

context="" yes=0 site=0 kubeconfig="" ns_site=slash-rc-site ns_app=slash-rc-app ns_relay=slash-rc-relay
while [ $# -gt 0 ]; do
  case "$1" in
    --context) context=$2; shift 2 ;;
    --yes) yes=1; shift ;;
    --site) site=1; shift ;;
    --kubeconfig) kubeconfig=$2; shift 2 ;;
    --site-namespace) ns_site=$2; shift 2 ;;
    --app-namespace) ns_app=$2; shift 2 ;;
    --relay-namespace) ns_relay=$2; shift 2 ;;
    *) sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
  esac
done
[ -n "$context" ] || { echo "Which cluster? Pass --context (kubectl config get-contexts lists yours)." >&2; exit 2; }

k() { if [ -n "$kubeconfig" ]; then kubectl --kubeconfig "$kubeconfig" --context "$context" "$@"; else kubectl --context "$context" "$@"; fi; }
failed=0
act() { # description, then the kubectl arguments
  local what=$1; shift
  if [ "$yes" = 0 ]; then echo "would $what: kubectl --context $context $*"; return; fi
  if k "$@" >/dev/null; then echo "done: $what"; else echo "FAILED: $what" >&2; failed=1; fi
}
routes() { # namespace: every kind of route the chart can make. Left out only if this cluster has no such kind
  local ns=$1 kind why
  for kind in ingresses.networking.k8s.io ingressroutes.traefik.io; do
    if why=$(k get "$kind" -n "$ns" -o name 2>&1 >/dev/null) || [[ $why != *"doesn't have a resource type"* ]]; then
      act "delete $kind in $ns" delete "$kind" -n "$ns" -l app.kubernetes.io/part-of=slash-rc-cloud --ignore-not-found
    fi
  done
}

act "stop the relay, which ends every open connection" scale deployment/slash-rc-relay -n "$ns_relay" --replicas=0
routes "$ns_relay"
routes "$ns_app"
act "stop the app" scale deployment/slash-rc-app -n "$ns_app" --replicas=0
if [ "$site" = 1 ]; then routes "$ns_site"; act "stop the public page" scale deployment/slash-rc-site -n "$ns_site" --replicas=0; fi

if [ "$yes" = 0 ]; then echo; echo "Nothing was changed. Add --yes to do it."; exit 0; fi
# A gateway takes a moment to forget a route, so what counts is that the pods are gone. Only a Deployment's own pods
# carry a pod-template-hash.
gone() {
  local grace
  grace=$(k get deployment "$2" -n "$1" -o "jsonpath={.spec.template.spec.terminationGracePeriodSeconds}" 2>/dev/null) || true
  k wait pod -n "$1" -l "app.kubernetes.io/name=$2,pod-template-hash" --for=delete --timeout="$((${grace:-120} + 30))s" >/dev/null || { echo "FAILED: $2 is still running" >&2; failed=1; }
}
if [ "$failed" = 0 ]; then
  gone "$ns_relay" slash-rc-relay
  gone "$ns_app" slash-rc-app
  if [ "$site" = 1 ]; then gone "$ns_site" slash-rc-site; fi
fi
if [ "$failed" = 1 ]; then echo "Not everything worked. If in doubt, close the way in: see \"Switching it off\" in docs/cloud/operations.md." >&2; exit 1; fi
cat <<TEXT

Hosted access is off. Local mode is unaffected.
The next helm upgrade would bring it back, so make it stick in your values file: stage: policy, routes.enabled: false.
TEXT
