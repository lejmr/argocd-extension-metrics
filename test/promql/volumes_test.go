package promql

import (
	"net/url"
	"testing"
)

func TestDisk(t *testing.T) {
	// two disks, and the kubelet of the second node also has the shared volume; "data-db-stage-0" belongs to another workload
	server := metricsServer(t, `load 30s
  container_fs_writes_bytes_total{namespace="a",pod="db-0",container="db",device="/dev/sda"} 0+300x60
  container_fs_writes_bytes_total{namespace="a",pod="db-0",container="db",device="/dev/sdb"} 0+600x60
  container_fs_writes_bytes_total{namespace="a",pod="db-1",container="db",device="/dev/sda"} 0+900x60
  container_fs_writes_bytes_total{namespace="a",pod="db-1",device="/dev/sda"} 0+900x60
  kubelet_volume_stats_used_bytes{namespace="a",persistentvolumeclaim="data-db-0",node="1"} 60x60
  kubelet_volume_stats_capacity_bytes{namespace="a",persistentvolumeclaim="data-db-0",node="1"} 80x60
  kubelet_volume_stats_used_bytes{namespace="a",persistentvolumeclaim="shared",node="1"} 10x60
  kubelet_volume_stats_used_bytes{namespace="a",persistentvolumeclaim="shared",node="2"} 10x60
  kubelet_volume_stats_capacity_bytes{namespace="a",persistentvolumeclaim="shared",node="1"} 100x60
  kubelet_volume_stats_capacity_bytes{namespace="a",persistentvolumeclaim="shared",node="2"} 100x60
  kubelet_volume_stats_used_bytes{namespace="a",persistentvolumeclaim="data-db-stage-0",node="1"} 99x60
  kubelet_volume_stats_capacity_bytes{namespace="a",persistentvolumeclaim="data-db-stage-0",node="1"} 100x60
  kubelet_volume_stats_used_bytes{namespace="b",persistentvolumeclaim="data-db-0",node="1"} 99x60
`)
	const written = "resources/graphs/disk_written"
	assertValues(t, map[string]float64{"db-0": 30, "db-1": 30}, at(t, server, "statefulset", written, "pod", end, workloads("StatefulSet/a/db")))
	assertValues(t, map[string]float64{"": 60}, at(t, server, "statefulset", written, "pod", end, totalOf("StatefulSet/a/db")))

	claims := url.Values{"claims": {"a/data-db-*,a/shared"}}
	assertValues(t, map[string]float64{"data-db-0": 75, "shared": 10}, at(t, server, "statefulset", "volumes/graphs/volume_usage", "volume", end, claims))
	assertValues(t, map[string]float64{"data-db-0": 60, "shared": 10}, at(t, server, "statefulset", "volumes/graphs/volume_used", "volume", end, claims))
}
