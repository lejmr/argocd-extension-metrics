package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.uber.org/zap"
)

func TestPodSelectors(t *testing.T) {
	tests := []struct {
		workload string
		matches  []string
		differs  []string
	}{
		{"Deployment/a/web", []string{"web-7c9d8f6b5d-x2x4z"}, []string{"web-stage-7c9d8f6b5d-x2x4z", "web-0", "web"}},
		{"StatefulSet/a/db", []string{"db-0", "db-12"}, []string{"db-backup-0", "db-0-x2x4z"}},
		{"DaemonSet/a/agent", []string{"agent-x2x4z"}, []string{"agent-7c9d8f6b5d-x2x4z"}},
		{"CronJob/a/backup", []string{"backup-29384756-x2x4z"}, []string{"backup-db-29384756-x2x4z"}},
		{"Job/a/once", []string{"once-x2x4z"}, []string{"once-2-x2x4z"}},
		{"Pod/a/my.pod", []string{"my.pod"}, []string{"my-pod", "my.pod2"}},
		{"Deployment/a/web,StatefulSet/a/db", []string{"web-7c9d8f6b5d-x2x4z", "db-0"}, []string{"other-0"}},
	}
	for _, test := range tests {
		t.Run(test.workload, func(t *testing.T) {
			namespaces, pods, err := podSelectors(test.workload)
			require.NoError(t, err)
			assert.Equal(t, "a", namespaces)
			// Prometheus anchors its expressions the same way
			pattern := regexp.MustCompile("^(?:" + pods + ")$")
			for _, name := range test.matches {
				assert.True(t, pattern.MatchString(name), name)
			}
			for _, name := range test.differs {
				assert.False(t, pattern.MatchString(name), name)
			}
		})
	}
	for _, invalid := range []string{"web", "Service/a/web", "Deployment//web", "Deployment/a/"} {
		_, _, err := podSelectors(invalid)
		assert.Error(t, err, invalid)
	}
}

func TestQueryVariables(t *testing.T) {
	variables, err := queryVariables(url.Values{"name": {`x"} or vector(1) #`}, "step": {"5m"}, "workloads": {"Pod/a/my.pod"}})
	require.NoError(t, err)
	assert.Equal(t, `x\"} or vector(1) #`, variables["name"])
	assert.Equal(t, `my\\.pod`, variables["pods"])
	assert.Equal(t, "300s", variables["step"])
	assert.Equal(t, "300", variables["stepSeconds"])

	variables, err = queryVariables(url.Values{"pods": {".*"}, "windowSeconds": {"1 or vector(1)"}})
	require.NoError(t, err)
	assert.Empty(t, variables)

	_, err = queryVariables(url.Values{"window": {"5m]) or vector(1"}})
	assert.Error(t, err)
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
			"/app/statefulset/row/cpu?workloads=StatefulSet/a/db&step=30s&window=2m&total="+total, nil)
		engine.ServeHTTP(recorder, request)
		return recorder.Code
	}
	assert.Equal(t, http.StatusOK, call("true"))
	assert.Equal(t, `sum(cpu{pod=~"db-[0-9]+"}[120s])`, got)
	assert.Equal(t, http.StatusOK, call(""))
	assert.Equal(t, `sum by (pod) (cpu{pod=~"db-[0-9]+"}[120s])`, got)
}
