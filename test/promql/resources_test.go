package promql

import (
	"net/url"
	"testing"
	"time"
)

const (
	cpu      = "resources/graphs/cpu"
	memory   = "resources/graphs/memory"
	received = "resources/graphs/network_received"
)

func workloads(value string) url.Values { return url.Values{"workloads": {value}} }
func totalOf(value string) url.Values   { return url.Values{"workloads": {value}, "total": {"true"}} }
func jobs(value string) url.Values      { return url.Values{"workloads": {value}, "batch": {"true"}} }
func totalOfJobs(value string) url.Values {
	return url.Values{"workloads": {value}, "batch": {"true"}, "total": {"true"}}
}

// web-stage and the sandbox must not count; the second endpoint of the kubelet reports the same container again.
const deployment = `load 30s
  container_cpu_usage_seconds_total{namespace="a",pod="web-7c9d8f6b5d-x2x4z",container="web",image="web"} 0+3x60
  container_cpu_usage_seconds_total{namespace="a",pod="web-7c9d8f6b5d-x2x4z",container="web",endpoint="resource"} 0+3x60
  container_cpu_usage_seconds_total{namespace="a",pod="web-7c9d8f6b5d-x2x4z",container="proxy",image="proxy"} 0+6x60
  container_cpu_usage_seconds_total{namespace="a",pod="web-7c9d8f6b5d-x2x4z",container="POD"} 0+30x60
  container_cpu_usage_seconds_total{namespace="a",pod="web-7c9d8f6b5d-x2x4z"} 0+9x60
  container_cpu_usage_seconds_total{namespace="a",pod="web-7c9d8f6b5d-b9k4m",container="web",image="web"} 0+12x60
  container_cpu_usage_seconds_total{namespace="a",pod="web-stage-7c9d8f6b5d-b9k4m",container="web",image="web"} 0+90x60
  container_memory_working_set_bytes{namespace="a",pod="web-7c9d8f6b5d-x2x4z",container="web",image="web"} 100x60
  container_memory_working_set_bytes{namespace="a",pod="web-7c9d8f6b5d-x2x4z",container="web",endpoint="resource"} 100x60
  container_memory_working_set_bytes{namespace="a",pod="web-7c9d8f6b5d-x2x4z",container="proxy",image="proxy"} 20x60
  container_memory_working_set_bytes{namespace="a",pod="web-7c9d8f6b5d-x2x4z"} 120x60
  container_memory_working_set_bytes{namespace="a",pod="web-7c9d8f6b5d-b9k4m",container="web",image="web"} 80x60
  container_network_receive_bytes_total{namespace="a",pod="web-7c9d8f6b5d-x2x4z",interface="eth0"} 0+300x60
  container_network_receive_bytes_total{namespace="a",pod="web-7c9d8f6b5d-x2x4z",interface="eth1"} 0+30x60
`

func TestDeployment(t *testing.T) {
	server := metricsServer(t, deployment)
	const web, end = "Deployment/a/web", 20 * time.Minute
	assertValues(t, map[string]float64{"web-7c9d8f6b5d-x2x4z": 0.3, "web-7c9d8f6b5d-b9k4m": 0.4}, at(t, server, "deployment", cpu, "pod", end, workloads(web)))
	assertValues(t, map[string]float64{"": 0.7}, at(t, server, "deployment", cpu, "pod", end, totalOf(web)))
	assertValues(t, map[string]float64{"web-7c9d8f6b5d-x2x4z": 120, "web-7c9d8f6b5d-b9k4m": 80}, at(t, server, "deployment", memory, "pod", end, workloads(web)))
	assertValues(t, map[string]float64{"": 200}, at(t, server, "deployment", memory, "pod", end, totalOf(web)))
	assertValues(t, map[string]float64{"": 11}, at(t, server, "deployment", received, "pod", end, totalOf(web)))

	const pod = "Pod/a/web-7c9d8f6b5d-x2x4z"
	assertValues(t, map[string]float64{"web": 0.1, "proxy": 0.2}, at(t, server, "pod", cpu, "container", end, workloads(pod)))
	assertValues(t, map[string]float64{"web": 100, "proxy": 20}, at(t, server, "pod", memory, "container", end, workloads(pod)))
}

func TestRestartedContainer(t *testing.T) {
	// the counter starts again at zero after ten minutes
	server := metricsServer(t, `load 30s
  container_cpu_usage_seconds_total{namespace="a",pod="db-0",container="db"} 0+3x20 0+3x40
`)
	assertValues(t, map[string]float64{"": 0.1}, at(t, server, "statefulset", cpu, "pod", 9*time.Minute, totalOf("StatefulSet/a/db")))
	// without the first sample after the restart, whose start is not known
	assertValues(t, map[string]float64{"": 8. / 120}, at(t, server, "statefulset", cpu, "pod", 11*time.Minute, totalOf("StatefulSet/a/db")))
	assertValues(t, map[string]float64{"": 0.1}, at(t, server, "statefulset", cpu, "pod", 20*time.Minute, totalOf("StatefulSet/a/db")))
}

func TestShortRuns(t *testing.T) {
	// Every run was scraped once or twice, the first one had used 6 and the second one 12 seconds of the processor.
	server := metricsServer(t, `load 30s
  container_cpu_usage_seconds_total{namespace="a",pod="backup-29384000-x2x4z",container="c"} _x20 6 stale
  container_cpu_usage_seconds_total{namespace="a",pod="backup-29384001-b9k4m",container="c"} _x21 9 12 stale
`)
	const backup = "CronJob/a/backup"
	assertValues(t, map[string]float64{"": 18. / 120}, at(t, server, "cronjob", cpu, "pod", 11*time.Minute+30*time.Second, totalOfJobs(backup)))
	assertValues(t, map[string]float64{"backup-29384000-x2x4z": 6. / 120, "backup-29384001-b9k4m": 12. / 120},
		at(t, server, "cronjob", cpu, "pod", 11*time.Minute+30*time.Second, jobs(backup)))
	assertValues(t, map[string]float64{}, at(t, server, "cronjob", cpu, "pod", 20*time.Minute, totalOfJobs(backup)))
}

func TestLongJob(t *testing.T) {
	// one processor for more than two hours, with a gap of ten minutes in the scrapes after the first two
	server := metricsServer(t, `load 30s
  container_cpu_usage_seconds_total{namespace="a",pod="load-x2x4z",container="c"} 0+30x240 _x19 7800+30x60
`)
	const load = "Job/a/load"
	assertValues(t, map[string]float64{"": 1}, at(t, server, "job", cpu, "pod", time.Hour, totalOfJobs(load)))
	assertValues(t, map[string]float64{"": 1}, at(t, server, "job", cpu, "pod", 150*time.Minute, totalOfJobs(load)))
	// what was used in the gap comes at its end, but not the hours before it
	got := at(t, server, "job", cpu, "pod", 131*time.Minute, totalOfJobs(load))[""]
	if got < 1 || got > 6 {
		t.Errorf("%v processors after the gap", got)
	}
}

func TestMemoryOfJobs(t *testing.T) {
	server := metricsServer(t, `load 30s
  container_memory_working_set_bytes{namespace="a",pod="load-x2x4z",container="main"} 100x60
  container_memory_working_set_bytes{namespace="a",pod="load-x2x4z",container="helper"} 80x60
  container_memory_working_set_bytes{namespace="a",pod="load-b9k4m",container="main"} 90x60
`)
	const load, end = "Job/a/load", 20 * time.Minute
	assertValues(t, map[string]float64{"load-x2x4z": 180, "load-b9k4m": 90}, at(t, server, "job", memory, "pod", end, jobs(load)))
	assertValues(t, map[string]float64{"": 180}, at(t, server, "job", memory, "pod", end, totalOfJobs(load)))
}
