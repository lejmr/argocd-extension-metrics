package server

import (
	"fmt"
	"strings"
)

// The dashboards that work without any configuration. They need only what
// Prometheus usually has: the cAdvisor metrics of the kubelets and the metrics of ingress-nginx or Traefik.

var builtinIntervals = []string{"1h", "6h", "24h", "7d"}

const (
	usageGraph   = "usage"
	resourcesTab = "Resources"
	ingressTab   = "Ingress"
)

// builtinDashboard returns nil for a kind that has neither pods nor an ingress.
func builtinDashboard(groupKind string) *Dashboard {
	dash := &Dashboard{Name: "builtin", GroupKind: groupKind, Intervals: builtinIntervals}
	switch _, hasPods := podSuffixes[groupKind]; {
	case groupKind == "application":
		// the UI leaves out the second tab when the application has no ingress
		dash.Tabs, dash.Rows = inTab(resourcesTab, []*Row{resourcesRow(groupKind)})
		names, rows := inTab(ingressTab, []*Row{ingressRow()})
		dash.Tabs, dash.Rows = append(dash.Tabs, names...), append(dash.Rows, rows...)
	case groupKind == "ingress" || groupKind == "ingressroute":
		dash.Rows = []*Row{ingressRow()}
	case hasPods:
		dash.Rows = []*Row{resourcesRow(groupKind)}
	default:
		return nil
	}
	return dash
}

// resourcesRow shows CPU, memory and network: of a pod by its containers, of anything else as one sum or by pod.
func resourcesRow(groupKind string) *Row {
	const pods = `namespace=~"{{.namespaces}}",pod=~"{{.pods}}"`
	// without the totals of the pod and its sandbox
	const containers = pods + `,container!="",container!="POD"`
	label := "pod"
	if groupKind == "pod" {
		label = "container"
	}
	graph := func(name, title, unit, label string, query func(label string) string) *Graph {
		g := &Graph{
			Name:            name,
			Title:           title,
			GraphType:       usageGraph,
			MetricName:      label,
			YAxisUnit:       unit,
			QueryExpression: query(label),
		}
		if groupKind != "pod" {
			g.TotalQueryExpression = query("")
		}
		return g
	}
	counter := func(metric, selector string) func(string) string {
		return func(label string) string { return perSecond(metric+"{"+selector+"}", label) }
	}
	cpu := graph("cpu", "CPU", "cores", label, counter("container_cpu_usage_seconds_total", containers))
	cpu.Resource = "cpu"
	memory := graph("memory", "Memory (working set)", "bytes", label, func(label string) string {
		return level("container_memory_working_set_bytes{"+containers+"}", label)
	})
	memory.Resource = "memory"
	return &Row{
		Name: "resources",
		Graphs: []*Graph{
			cpu,
			memory,
			// the network counters belong to the pod, not to a container
			graph("network_received", "Network received", "bytes/s", "pod", counter("container_network_receive_bytes_total", pods)),
			graph("network_sent", "Network sent", "bytes/s", "pod", counter("container_network_transmit_bytes_total", pods)),
		},
	}
}

func aggregate(function, label string) string {
	if label == "" {
		return function
	}
	return function + " by (" + label + ")"
}

// perSecond is the increase of a counter over the whole window, not rate(): a pod that lived for a part of the
// window would count as if it ran all the time, so replaced pods would add up to more than was used.
func perSecond(series, label string) string {
	sum := aggregate("sum", label)
	// A run of a job may be scraped only once, and increase() needs two samples. Every run has counters
	// of its own that start at zero, so take the last value minus the value before the window.
	last := fmt.Sprintf("%s (max_over_time(%s[{{.window}}]))", sum, series)
	before := fmt.Sprintf("%s (%s offset {{.window}} and max_over_time(%s[{{.window}}]))", sum, series, series)
	batch := fmt.Sprintf("(%s - (%s or %s * 0))", last, before, last)
	return strings.Join([]string{
		"{{if and .batch .victoriaMetrics}}", fmt.Sprintf("%s (increase_pure(%s[{{.window}}]))", sum, series),
		"{{else if .batch}}", batch,
		"{{else}}", fmt.Sprintf("%s (increase(%s[{{.window}}]))", sum, series),
		"{{end}} / {{.windowSeconds}}",
	}, "")
}

// level is the current value of a gauge. Runs of a job come one after another and fit between two points,
// so it shows the largest one instead of their sum.
func level(series, label string) string {
	return fmt.Sprintf("{{if .batch}}%s (max_over_time(%s[{{.step}}])){{else}}%s (%s){{end}}",
		aggregate("max", label), series, aggregate("sum", label), series)
}
