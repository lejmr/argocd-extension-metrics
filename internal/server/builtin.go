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
	usageGraph      = "usage"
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
		dash.Tabs, dash.Rows = inTab(resourcesTab, []*Row{resourcesRow(groupKind), volumesRow()})
		names, rows := inTab(ingressTab, []*Row{ingressRow()})
		dash.Tabs, dash.Rows = append(dash.Tabs, names...), append(dash.Rows, rows...)
	case slices.Contains(ingressKinds, groupKind):
		dash.Rows = []*Row{ingressRow()}
	case groupKind == claimKind:
		dash.Rows = []*Row{volumesRow()}
	case hasPods:
		dash.Rows = []*Row{resourcesRow(groupKind), volumesRow()}
	default:
		return nil
	}
	return dash
}

// resourcesRow shows CPU, memory, network and disk: of a pod by its containers, of anything else as one sum or by pod.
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
	cpu := graph("cpu", "CPU", "cores", label, func(label string) string {
		return perSecond("container_cpu_usage_seconds_total{"+containers+"}", label, oncePerContainer)
	})
	cpu.Resource = "cpu"
	network := func(metric string) func(string) string {
		// one series for every interface
		all := func(expression string) string { return expression }
		return func(label string) string { return perSecond(metric+"{"+pods+"}", label, all) }
	}
	disk := func(metric string) func(string) string {
		// one series for every device
		each := func(expression string) string {
			return "max by (namespace, pod, container, device) (" + expression + ")"
		}
		return func(label string) string { return perSecond(metric+"{"+containers+"}", label, each) }
	}
	memory := graph("memory", "Memory (working set)", "bytes", label, func(label string) string {
		return memoryLevel("container_memory_working_set_bytes{"+containers+"}", label)
	})
	memory.Resource = "memory"
	return &Row{
		Name: "resources",
		Graphs: []*Graph{
			cpu,
			memory,
			// the network counters belong to the pod, not to a container
			graph("network_received", "Network received", "bytes/s", "pod", network("container_network_receive_bytes_total")),
			graph("network_sent", "Network sent", "bytes/s", "pod", network("container_network_transmit_bytes_total")),
			graph("disk_read", "Disk read", "bytes/s", label, disk("container_fs_reads_bytes_total")),
			graph("disk_written", "Disk written", "bytes/s", label, disk("container_fs_writes_bytes_total")),
		},
	}
}

func aggregate(function, label string) string {
	if label == "" {
		return function
	}
	return function + " by (" + label + ")"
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
	return fmt.Sprintf("%s ({{if and .batch .victoriaMetrics}}%s{{else if .batch}}%s{{else}}%s{{end}}) / {{.windowSeconds}}",
		aggregate("sum", label), pure, each(job), each(fmt.Sprintf("increase(%s[{{.window}}])", series)))
}

// memoryLevel is the memory of the containers now. Runs of a job come one after another and fit between
// two points, so all of them together are shown by the largest pod instead of their sum.
func memoryLevel(series, label string) string {
	now := oncePerContainer(series)
	peak := oncePerContainer(fmt.Sprintf("max_over_time(%s[{{.step}}])", series))
	if label == "" {
		return fmt.Sprintf("{{if .batch}}max (sum by (namespace, pod) (%s)){{else}}sum (%s){{end}}", peak, now)
	}
	return fmt.Sprintf("sum by (%s) ({{if .batch}}%s{{else}}%s{{end}})", label, peak, now)
}
