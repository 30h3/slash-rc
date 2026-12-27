{{/* How far the release goes: 1 policy, 2 workloads, 3 routes. */}}
{{- define "rc.stage" -}}
{{- index (dict "policy" 1 "workloads" 2 "routes" 3) .Values.stage -}}
{{- end -}}

{{/* The workloads that are switched on, in a fixed order, as "name" keys. */}}
{{- define "rc.workloads" -}}
{{- $on := list -}}
{{- range list "site" "app" "relay" -}}{{- if (index $.Values .).enabled -}}{{- $on = append $on . -}}{{- end -}}{{- end -}}
{{- join "," $on -}}
{{- end -}}

{{/* The labels that select one workload's pods: (dict "name" "relay" "root" $) */}}
{{- define "rc.selector" -}}
app.kubernetes.io/name: slash-rc-{{ .name }}
app.kubernetes.io/part-of: slash-rc-cloud
{{- end -}}

{{- define "rc.labels" -}}
{{ include "rc.selector" . }}
app.kubernetes.io/instance: {{ .root.Release.Name }}
app.kubernetes.io/version: {{ .root.Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .root.Release.Service }}
helm.sh/chart: {{ .root.Chart.Name }}-{{ .root.Chart.Version }}
{{- end -}}

{{/* An image by digest. A tag is only accepted in the test cluster. */}}
{{- define "rc.image" -}}
{{- $w := index .root.Values .name -}}
{{- $repo := required (printf "%s.image.repository is required" .name) $w.image.repository -}}
{{- if $w.image.digest -}}
{{- printf "%s@%s" $repo $w.image.digest -}}
{{- else if and .root.Values.lab.enabled $w.image.tag -}}
{{- printf "%s:%s" $repo $w.image.tag -}}
{{- else -}}
{{- fail (printf "%s.image.digest is required: images are named by digest, never by tag" .name) -}}
{{- end -}}
{{- end -}}

{{/* Every network policy, exactly as applied. */}}
{{- define "rc.policies" -}}
{{- $gateway := .Values.gateway -}}
{{- range $name := splitList "," (include "rc.workloads" .) }}
{{- $w := index $.Values $name }}
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: default-deny
  namespace: {{ $w.namespace }}
  labels:
    app.kubernetes.io/part-of: slash-rc-cloud
spec:
  # Every pod in the namespace, both directions, no exceptions: not even DNS.
  podSelector: {}
  policyTypes: [Ingress, Egress]
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: from-gateway
  namespace: {{ $w.namespace }}
  labels:
    app.kubernetes.io/part-of: slash-rc-cloud
spec:
  podSelector:
    matchLabels:
      {{- include "rc.selector" (dict "name" $name "root" $) | nindent 6 }}
  policyTypes: [Ingress]
  ingress:
    - from:
        # One peer with both selectors: a pod must match the namespace and the labels.
        - namespaceSelector:
            matchLabels:
              {{- toYaml $gateway.namespaceLabels | nindent 14 }}
          podSelector:
            matchLabels:
              {{- toYaml $gateway.podLabels | nindent 14 }}
      ports:
        - { protocol: TCP, port: 8080 }
{{- if and (eq $name "relay") $w.metrics.scraper.enabled }}
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: from-scraper
  namespace: {{ $w.namespace }}
  labels:
    app.kubernetes.io/part-of: slash-rc-cloud
spec:
  podSelector:
    matchLabels:
      {{- include "rc.selector" (dict "name" $name "root" $) | nindent 6 }}
  policyTypes: [Ingress]
  ingress:
    - from:
        - namespaceSelector:
            matchLabels:
              {{- toYaml $w.metrics.scraper.namespaceLabels | nindent 14 }}
          podSelector:
            matchLabels:
              {{- toYaml $w.metrics.scraper.podLabels | nindent 14 }}
      ports:
        - { protocol: TCP, port: 9090 }
{{- end }}
{{- end }}
{{- end -}}

{{/* What isolation evidence is about: these policies, on the nodes the pods may run on, with this start gate. */}}
{{- define "rc.policyHash" -}}
{{- list (include "rc.policies" .) (toJson .Values.scheduling) (omit .Values.policyGate "timeoutSeconds" | toJson) | join "\n" | sha256sum | trunc 16 -}}
{{- end -}}

{{/* Settings shared by every pod. */}}
{{- define "rc.podSpec" -}}
automountServiceAccountToken: false
enableServiceLinks: false
# These pods never look anything up, so they aren't told where your DNS servers are.
dnsPolicy: None
dnsConfig:
  nameservers: ["127.0.0.1"]
{{- with .Values.images.pullSecret }}
imagePullSecrets:
  - name: {{ . }}
{{- end }}
{{- with .Values.scheduling.nodeSelector }}
nodeSelector:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .Values.scheduling.tolerations }}
tolerations:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- end -}}

{{- define "rc.podSecurity" -}}
runAsNonRoot: true
runAsUser: {{ . }}
runAsGroup: {{ . }}
seccompProfile: { type: RuntimeDefault }
# No group may open a ping socket. k3s lets pings out whatever the policies say.
sysctls:
  - { name: net.ipv4.ping_group_range, value: "1 0" }
{{- end -}}

{{- define "rc.containerSecurity" -}}
allowPrivilegeEscalation: false
readOnlyRootFilesystem: true
runAsNonRoot: true
capabilities: { drop: [ALL] }
seccompProfile: { type: RuntimeDefault }
{{- end -}}
