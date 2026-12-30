package server

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

const ownTab = `"tabs": [{"name": "HTTP", "kinds": ["Deployment", "configmap"], "rows": [{"graphs": [{"title": "Requests", "queryExpression": "up"}]}]}]`

func TestOwnTab(t *testing.T) {
	ms := newTestServer(t, `{"prometheus": {`+ownTab+`}}`)
	pp := NewPrometheusProvider(ms.config.Prometheus, ms.logger)

	dash := pp.dashboard("app", "deployment")
	assert.Equal(t, []string{"Resources", "HTTP"}, dash.Tabs)
	assert.Equal(t, "Resources", dash.getRow("resources").Tab)
	assert.Equal(t, usageGraph, dash.getRow("tab1-row1").getGraph("graph1").GraphType)

	// other kinds stay as they are, and a kind without pods has only the own tab
	assert.Empty(t, pp.dashboard("app", "pod").Tabs)
	assert.Equal(t, []string{"HTTP"}, pp.dashboard("app", "configmap").Tabs)
}

func TestOwnTabNextToConfiguredDashboard(t *testing.T) {
	ms := newTestServer(t, `{"prometheus": {"applications": [{"default": true, "dashboards": [
		{"groupKind": "deployment", "tabs": ["Golden Signal"], "rows": [{"name": "pod", "tab": "Golden Signal"}]}]}], `+ownTab+`}}`)
	pp := NewPrometheusProvider(ms.config.Prometheus, ms.logger)
	for range 2 {
		// asking twice must not add the tab twice
		assert.Equal(t, []string{"Golden Signal", "HTTP"}, pp.dashboard("app", "deployment").Tabs)
	}
}

func TestInvalidTab(t *testing.T) {
	assert.Error(t, prepareTabs([]*Tab{{Name: "HTTP"}}))
	assert.Error(t, prepareTabs([]*Tab{{Name: "HTTP", Rows: []*Row{{Graphs: []*Graph{{Title: "Requests"}}}}}}))
}
