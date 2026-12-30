package server

import (
	"fmt"
	"regexp"
	"strings"
)

// scopeVolumes marks a row about the volumes of a resource, not about its pods.
const scopeVolumes = "volumes"

const claimKind = "persistentvolumeclaim"

// claimSelectors turns "namespace/name" items of PersistentVolumeClaims into the variables that find their volumes.
// A StatefulSet has one claim for each pod, "data-db-*" stands for all of them.
func claimSelectors(claims string) (map[string]string, error) {
	var namespaces, names []string
	for _, claim := range splitItems(claims) {
		namespace, name, _ := strings.Cut(claim, "/")
		if namespace == "" || name == "" || strings.Contains(name, "/") {
			return nil, fmt.Errorf("invalid claim %q, expected namespace/name", claim)
		}
		namespaces = append(namespaces, regexp.QuoteMeta(namespace))
		if template, ok := strings.CutSuffix(name, "-*"); ok {
			names = append(names, regexp.QuoteMeta(template)+"-[0-9]+")
		} else {
			names = append(names, regexp.QuoteMeta(name))
		}
	}
	return map[string]string{
		"claimNamespaces": patternsOrNothing(namespaces),
		"claims":          patternsOrNothing(names),
	}, nil
}

// volumesRow shows how full the volumes are. The kubelet measures them, but not those of the type hostPath.
func volumesRow() *Row {
	// a volume that is mounted on more nodes is reported by each of them
	stats := func(metric string) string {
		return fmt.Sprintf(`max by (namespace, persistentvolumeclaim) (%s{namespace=~"{{.claimNamespaces}}",persistentvolumeclaim=~"{{.claims}}"})`, metric)
	}
	graph := func(name, title, unit, query string) *Graph {
		return &Graph{
			Name: name, Title: title, GraphType: usageGraph, MetricName: "volume", YAxisUnit: unit,
			QueryExpression: fmt.Sprintf(`max by (volume) (label_replace(%s,"volume","$1","persistentvolumeclaim","(.*)"))`, query),
		}
	}
	used := stats("kubelet_volume_stats_used_bytes")
	return &Row{
		Name:  "volumes",
		Scope: scopeVolumes,
		Graphs: []*Graph{
			graph("volume_usage", "Volume usage", "%", "100 * "+used+" / "+stats("kubelet_volume_stats_capacity_bytes")),
			graph("volume_used", "Volume used", "bytes", used),
		},
	}
}
