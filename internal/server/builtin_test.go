package server

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.uber.org/zap"
)

func newTestServer(t *testing.T, config string) *O11yServer {
	t.Helper()
	path := filepath.Join(t.TempDir(), "config.json")
	if config != "" {
		require.NoError(t, os.WriteFile(path, []byte(config), 0o600))
	}
	ms := NewO11yServer(zap.NewNop().Sugar(), 0, false, "http://prometheus")
	require.NoError(t, ms.readConfig(path))
	return &ms
}

func TestNoConfiguration(t *testing.T) {
	ms := newTestServer(t, "")
	assert.Equal(t, "http://prometheus", ms.config.Prometheus.Provider.Address)
	pp := NewPrometheusProvider(ms.config.Prometheus, ms.logger)
	for kind := range podSuffixes {
		assert.NotNil(t, pp.dashboard("app", kind), kind)
	}
	assert.NotNil(t, pp.dashboard("app", "application"))
	assert.Equal(t, []string{"Resources", "Ingress"}, pp.dashboard("app", "application").Tabs)
	assert.NotNil(t, pp.dashboard("app", "ingress"))
	assert.Nil(t, pp.dashboard("app", "configmap"))
	// a pod is split by its containers and has no sum
	assert.Equal(t, "container", pp.dashboard("app", "pod").getRow("resources").getGraph("cpu").MetricName)
	assert.Empty(t, pp.dashboard("app", "pod").getRow("resources").getGraph("cpu").TotalQueryExpression)
}

func TestConfiguredDashboardWins(t *testing.T) {
	ms := newTestServer(t, `{"prometheus": {
		"applications": [{"name": "default", "default": true, "dashboards": [{"name": "mine", "groupKind": "pod"}]}],
		"provider": {"address": "http://other", "scrapeInterval": "1m"}}}`)
	assert.Equal(t, "http://other", ms.config.Prometheus.Provider.Address)
	pp := NewPrometheusProvider(ms.config.Prometheus, ms.logger)
	assert.Equal(t, "mine", pp.dashboard("app", "pod").Name)
	assert.Equal(t, "builtin", pp.dashboard("app", "deployment").Name)
}
