package promql

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"testing"
	"time"

	"github.com/argoproj-labs/argocd-metric-ext-server/internal/server"
	"github.com/prometheus/common/model"
	"github.com/prometheus/prometheus/promql"
	"github.com/prometheus/prometheus/promql/promqltest"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.uber.org/zap"
)

// metricsServer runs the real server without a configuration. Prometheus behind it is the real
// query engine over series in the notation of promtool: "load 30s", then lines of samples.
func metricsServer(t *testing.T, series string) string {
	t.Helper()
	t.Chdir(t.TempDir())
	storage := promqltest.LoadedStorage(t, series)
	t.Cleanup(func() { _ = storage.Close() })
	engine := promqltest.NewTestEngine(t, false, 5*time.Minute, promqltest.DefaultMaxSamplesPerQuery)
	prometheus := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		number := func(name string) float64 {
			value, _ := strconv.ParseFloat(r.Form.Get(name), 64)
			return value
		}
		var result *promql.Result
		query, err := engine.NewRangeQuery(r.Context(), storage, nil, r.Form.Get("query"),
			time.Unix(int64(number("start")), 0), time.Unix(int64(number("end")), 0), time.Duration(number("step")*float64(time.Second)))
		if err == nil {
			defer query.Close()
			result = query.Exec(r.Context())
			err = result.Err
		}
		w.Header().Set("Content-Type", "application/json")
		if err != nil {
			w.WriteHeader(http.StatusBadRequest)
			_ = json.NewEncoder(w).Encode(map[string]string{"status": "error", "errorType": "bad_data", "error": err.Error()})
			return
		}
		data := map[string]any{"resultType": "matrix", "result": result.Value}
		_ = json.NewEncoder(w).Encode(map[string]any{"status": "success", "data": data})
	}))
	t.Cleanup(prometheus.Close)

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	port := listener.Addr().(*net.TCPAddr).Port
	require.NoError(t, listener.Close())
	metrics := server.NewO11yServer(zap.NewNop().Sugar(), port, false, prometheus.URL)
	go metrics.Run(context.Background())
	address := fmt.Sprintf("http://127.0.0.1:%d", port)
	require.Eventually(t, func() bool {
		response, err := http.Get(address + "/healthz")
		if err != nil {
			return false
		}
		return response.Body.Close() == nil
	}, 5*time.Second, 10*time.Millisecond)
	return address
}

// at asks for a graph the way the UI does and returns the values at one time after the start
// of the series, by the value of the label that tells them apart. The window is two minutes.
func at(t *testing.T, address, kind, graph, label string, after time.Duration, parameters url.Values) map[string]float64 {
	t.Helper()
	query := url.Values{"application_name": {"shop"}, "project": {"default"}, "duration": {"600s"}, "step": {"30s"}}
	query.Set("end", strconv.Itoa(int(after.Seconds())))
	for key, values := range parameters {
		query[key] = values
	}
	request, err := http.NewRequest(http.MethodGet, address+"/api/applications/shop/groupkinds/"+kind+"/rows/"+graph+"?"+query.Encode(), nil)
	require.NoError(t, err)
	request.Header.Set("Argocd-Application-Name", "argocd:shop")
	request.Header.Set("Argocd-Project-Name", "default")
	response, err := http.DefaultClient.Do(request)
	require.NoError(t, err)
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	require.NoError(t, err)
	require.Equal(t, http.StatusOK, response.StatusCode, string(body))
	var answer struct{ Data model.Matrix }
	require.NoError(t, json.Unmarshal(body, &answer))
	result := map[string]float64{}
	for _, series := range answer.Data {
		for _, sample := range series.Values {
			if sample.Timestamp.Unix() == int64(after.Seconds()) {
				result[string(series.Metric[model.LabelName(label)])] = float64(sample.Value)
			}
		}
	}
	return result
}

func assertValues(t *testing.T, want, got map[string]float64) {
	t.Helper()
	assert.InDeltaMapValues(t, want, got, 1e-6)
}
