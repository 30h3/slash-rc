// What a set of NetworkPolicies permits, following the Kubernetes rules: a pod nobody selects is open; once selected, only
// what some policy allows gets through; a connection needs both the sender's and the receiver's side to allow it.
import net from "node:net";

const matches = (selector, labels) => {
  const { matchLabels = {}, matchExpressions = [], ...rest } = selector;
  if (Object.keys(rest).length || matchExpressions.length) throw new Error("the evaluator only knows matchLabels");
  return Object.entries(matchLabels).every(([k, v]) => labels[k] === v);
};
function peerMatches(peer, other) {
  if (peer.ipBlock) {
    const { cidr, ...rest } = peer.ipBlock, [address, bits] = cidr.split("/"), range = new net.BlockList();
    if (Object.keys(rest).length) throw new Error("the evaluator knows no exceptions");
    range.addSubnet(address, Number(bits));
    return Boolean(other.ip) && range.check(other.ip);
  }
  if (other.outside) return false; // selectors only ever name pods
  // A peer with one selector is broader than it looks: that is what this has to notice.
  const inNamespace = peer.namespaceSelector ? matches(peer.namespaceSelector, other.namespaceLabels) : other.namespace === peer.policyNamespace;
  return inNamespace && (peer.podSelector ? matches(peer.podSelector, other.labels) : true);
}
function sideAllows(policies, direction, pod, other, port, protocol) {
  if (pod.outside) return true;
  const type = direction === "ingress" ? "Ingress" : "Egress";
  const selecting = policies.filter((p) => p.metadata.namespace === pod.namespace && p.spec.policyTypes.includes(type) && matches(p.spec.podSelector, pod.labels));
  if (!selecting.length) return true;
  return selecting.some((p) => (p.spec[direction] || []).some((rule) => {
    const peers = rule[direction === "ingress" ? "from" : "to"];
    const ports = rule.ports;
    return (!peers || peers.some((x) => peerMatches({ ...x, policyNamespace: p.metadata.namespace }, other)))
      && (!ports || ports.some((x) => (x.protocol || "TCP") === protocol && (x.port === undefined || x.port === port)));
  }));
}
export const permits = (policies, from, to, port, protocol = "TCP") =>
  sideAllows(policies, "egress", from, to, port, protocol) && sideAllows(policies, "ingress", to, from, port, protocol);
