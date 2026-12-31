package server

import (
	"fmt"
	"slices"
)

// The dashboards that work without any configuration. They need only what
// Prometheus usually has: the metrics of the kubelets with their cAdvisor and of ingress-nginx or Traefik.

var ingressKinds = []string{"ingress", "ingressroute"}

var builtinIntervals = []string{"1h", "6h", "24h", "7d"}

const (
	lineGraph       = "line"
	resourcesTab    = "Resources"
	ingressTab      = "Ingress"
	applicationKind = "application"
)

// builtinDashboard returns nil for a kind that has no pods, requests or volume.
func builtinDashboard(groupKind string) *Dashboard {
	dash := &Dashboard{Name: "builtin", GroupKind: groupKind, Intervals: builtinIntervals}
	switch _, hasPods := podNames[groupKind]; {
	case groupKind == applicationKind:
		// the UI leaves out the second tab when the application has no ingress, and the volumes when there are none
		dash.Tabs, dash.Rows = inTab(resourcesTab, append(resourcesRows(groupKind), volumesRows()...))
		names, rows := inTab(ingressTab, ingressRows())
		dash.Tabs, dash.Rows = append(dash.Tabs, names...), append(dash.Rows, rows...)
	case slices.Contains(ingressKinds, groupKind):
		dash.Rows = ingressRows()
	case groupKind == claimKind:
		dash.Rows = volumesRows()
	case hasPods:
		dash.Rows = append(resourcesRows(groupKind), volumesRows()...)
	default:
		return nil
	}
	return dash
}

// resourcesRows show CPU, memory, network and disk: of a pod by its containers, of anything else by pod.
func resourcesRows(groupKind string) []*Row {
	const pods = `namespace=~"{{.namespaces}}",pod=~"{{.pods}}"`
	// without the totals of the pod and its sandbox
	const containers = pods + `,container!="",container!="POD"`
	label := "pod"
	if groupKind == "pod" {
		label = "container"
	}
	network := func(metric string) string {
		// one series for every interface; the counters belong to the pod, not to a container
		all := func(expression string) string { return expression }
		return perSecond(metric+"{"+pods+"}", "pod", all) + " / 1000"
	}
	disk := func(metric string) string {
		// one series for every device
		each := func(expression string) string {
			return "max by (namespace, pod, container, device) (" + expression + ")"
		}
		return perSecond(metric+"{"+containers+"}", label, each) + " / 1000"
	}
	rows := []*Row{
		lineRow("", Graph{Name: "cpu", Title: "CPU", MetricName: label, YAxisUnit: "cores", ValueRounding: 3,
			QueryExpression: perSecond("container_cpu_usage_seconds_total{"+containers+"}", label, oncePerContainer)}),
		lineRow("", Graph{Name: "memory", Title: "Memory", Description: "Working set", MetricName: label, YAxisUnit: "MiB", level: true,
			QueryExpression: memoryLevel("container_memory_working_set_bytes{"+containers+"}", label) + " / 1048576"}),
		lineRow("", Graph{Name: "network_received", Title: "Network received", MetricName: "pod", YAxisUnit: "kB/s",
			QueryExpression: network("container_network_receive_bytes_total")}),
		lineRow("", Graph{Name: "network_sent", Title: "Network sent", MetricName: "pod", YAxisUnit: "kB/s",
			QueryExpression: network("container_network_transmit_bytes_total")}),
		lineRow("", Graph{Name: "disk_read", Title: "Disk read", MetricName: label, YAxisUnit: "kB/s",
			QueryExpression: disk("container_fs_reads_bytes_total")}),
		lineRow("", Graph{Name: "disk_written", Title: "Disk written", MetricName: label, YAxisUnit: "kB/s",
			QueryExpression: disk("container_fs_writes_bytes_total")}),
	}
	for _, row := range rows {
		row.Graphs[0].MaxSeries = maxPods
	}
	return rows
}

// as many as the UI has colors
const maxPods = 19

// lineRow is a row with one graph over its whole width, two of them do not fit next to each other.
func lineRow(scope string, graph Graph) *Row {
	graph.GraphType = lineGraph
	if graph.ValueRounding == 0 {
		graph.ValueRounding = 2
	}
	return &Row{Name: graph.Name, Title: graph.Title, Scope: scope, Graphs: []*Graph{&graph}}
}

// oncePerContainer counts a container once, although a kubelet that is scraped at /metrics/cadvisor
// and at /metrics/resource reports it twice under the same names.
func oncePerContainer(expression string) string {
	return "max by (namespace, pod, container) (" + expression + ")"
}

// How far back a job is looked for before the window, so that a gap in the scrapes does not make it look new.
const jobLookback = "1h"

// perSecond is the increase of a counter over the whole window, not rate(): a pod that lived for a part of the
// window would count as if it ran all the time, so replaced pods would add up to more than was used.
func perSecond(series, label string, each func(string) string) string {
	// A run of a job may be scraped only once, and increase() needs two samples. Every run has counters
	// of its own that start at zero, so take the last value minus the value before the window.
	last := fmt.Sprintf("max_over_time(%s[{{.window}}])", series)
	before := fmt.Sprintf("max_over_time(%s[%s] offset {{.window}})", series, jobLookback)
	job := fmt.Sprintf("clamp_min(%s - (%s or %s * 0), 0)", last, before, last)
	// The same in one step. Only VictoriaMetrics has it, and only sum() right around it takes a fraction of the
	// memory, so here a container that is scraped twice counts twice.
	pure := fmt.Sprintf("increase_pure(%s[{{.window}}])", series)
	return fmt.Sprintf("sum by (%s) ({{if and .batch .victoriaMetrics}}%s{{else if .batch}}%s{{else}}%s{{end}}) / {{.windowSeconds}}",
		label, pure, each(job), each(fmt.Sprintf("increase(%s[{{.window}}])", series)))
}

// memoryLevel is the memory of the containers now. A run of a job can fit between two points, so there it is the peak.
func memoryLevel(series, label string) string {
	return fmt.Sprintf("sum by (%s) ({{if .batch}}%s{{else}}%s{{end}})", label,
		oncePerContainer(fmt.Sprintf("max_over_time(%s[{{.step}}])", series)), oncePerContainer(series))
}
