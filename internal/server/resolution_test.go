package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/prometheus/common/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.uber.org/zap"
)

func TestAddResolution(t *testing.T) {
	tests := []struct {
		step   time.Duration
		scrape time.Duration
		window string
	}{
		{30 * time.Second, 0, "120s"},
		{30 * time.Second, 10 * time.Second, "120s"},
		{30 * time.Second, time.Minute, "240s"},
		{30 * time.Minute, time.Minute, "1800s"},
	}
	for _, test := range tests {
		// what the browser sends is replaced
		variables := map[string]string{"window": "1s]) or vector(1"}
		addResolution(variables, test.step, model.Duration(test.scrape))
		assert.Equal(t, test.window, variables["window"])
	}
}

func TestParseDuration(t *testing.T) {
	for value, want := range map[string]time.Duration{"1h": time.Hour, "1h30m": 90 * time.Minute, "7d": 7 * 24 * time.Hour} {
		got, err := parseDuration(value)
		require.NoError(t, err)
		assert.Equal(t, want, got)
	}
	_, err := parseDuration("1h]) or vector(1")
	assert.Error(t, err)
}

func TestQueryParameters(t *testing.T) {
	request := httptest.NewRequest(http.MethodPost, "/?project=default", strings.NewReader("workloads=Pod/a/web&project=other"))
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	parameters, err := queryParameters(request)
	require.NoError(t, err)
	assert.Equal(t, "Pod/a/web", parameters.Get("workloads"))
	assert.Equal(t, []string{"default"}, parameters["project"])
}

func TestDefaultDashboard(t *testing.T) {
	app := Application{DefaultDashboard: &Dashboard{}}
	assert.NotNil(t, app.getDashBoard("job"))
	assert.Nil(t, app.getDashBoard("application"))
}

func TestQueryRange(t *testing.T) {
	now := time.Unix(1000030, 0)
	r, err := queryRange(url.Values{}, time.Hour, now)
	require.NoError(t, err)
	assert.Equal(t, now, r.End)
	assert.Equal(t, time.Minute, r.Step)

	r, err = queryRange(url.Values{"step": {"300s"}, "end": {"1000030"}}, time.Hour, now)
	require.NoError(t, err)
	assert.Zero(t, r.End.Unix()%300)
	assert.Equal(t, time.Hour, r.End.Sub(r.Start))

	for _, query := range []url.Values{{"step": {"0s"}}, {"step": {"1s"}}, {"step": {"300s"}, "end": {"x"}}} {
		_, err = queryRange(query, 24*time.Hour, now)
		assert.Error(t, err)
	}
}

func TestTotalQuery(t *testing.T) {
	var got string
	prometheus := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		got = r.Form.Get("query")
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"status":"success","data":{"resultType":"matrix","result":[]}}`))
	}))
	defer prometheus.Close()
	config := &MetricsConfigProvider{
		Provider: provider{Address: prometheus.URL},
		Applications: []Application{{Default: true, DefaultDashboard: &Dashboard{Rows: []*Row{{Name: "row", Graphs: []*Graph{{
			Name:                 "cpu",
			QueryExpression:      `sum by (pod) (cpu{pod=~"{{.pods}}"}[{{.window}}])`,
			TotalQueryExpression: `sum(cpu{pod=~"{{.pods}}"}[{{.window}}])`,
		}}}}}}},
	}
	pp := NewPrometheusProvider(config, zap.NewNop().Sugar())
	require.NoError(t, pp.init())
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	engine.GET("/:application/:groupkind/:row/:graph", pp.execute)
	call := func(total string) int {
		recorder := httptest.NewRecorder()
		request, _ := http.NewRequestWithContext(context.Background(), http.MethodGet,
			"/app/statefulset/row/cpu?workloads=StatefulSet/a/db&step=30s&total="+total, nil)
		engine.ServeHTTP(recorder, request)
		return recorder.Code
	}
	assert.Equal(t, http.StatusOK, call("true"))
	assert.Equal(t, `sum(cpu{pod=~"db-[0-9]+"}[120s])`, got)
	assert.Equal(t, http.StatusOK, call(""))
	assert.Equal(t, `sum by (pod) (cpu{pod=~"db-[0-9]+"}[120s])`, got)
}
