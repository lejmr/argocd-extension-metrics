package server

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

const ownTab = `"tabs": [{"name": "HTTP", "kinds": ["Deployment", "job"], "rows": [{"graphs": [{"title": "Requests", "queryExpression": "up"}]}]}]`

func TestOwnTab(t *testing.T) {
	ms := newTestServer(t, `{"prometheus": {`+ownTab+`}}`)
	pp := NewPrometheusProvider(ms.config.Prometheus, ms.logger)

	dash := pp.dashboard("app", "deployment")
	assert.Equal(t, []string{"Resources", "HTTP"}, dash.Tabs)
	assert.Equal(t, "Resources", dash.getRow("resources").Tab)
	assert.Equal(t, usageGraph, dash.getRow("tab1-row1").getGraph("graph1").GraphType)

	// other kinds stay as they are
	assert.Empty(t, pp.dashboard("app", "pod").Tabs)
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

func TestTabsOfOneName(t *testing.T) {
	tab := func(name string) *Tab {
		return &Tab{Name: name, Rows: []*Row{{Graphs: []*Graph{{Title: "Requests", QueryExpression: "up"}}}}}
	}
	tabs := []*Tab{tab("Resources"), tab("HTTP"), tab("HTTP")}
	assert.NoError(t, prepareTabs(tabs))
	dash := withTabs(builtinDashboard("pod"), "pod", tabs)
	assert.Equal(t, []string{"Resources", "HTTP"}, dash.Tabs)
	assert.Len(t, dash.Rows, 4)
	assert.Equal(t, "HTTP", dash.getRow("tab3-row1").Tab)
}

func TestInvalidTab(t *testing.T) {
	valid := []*Row{{Graphs: []*Graph{{Title: "Requests", QueryExpression: "up"}}}}
	assert.ErrorContains(t, prepareTabs([]*Tab{{Name: "HTTP", Kinds: []string{"Deploymnet"}, Rows: valid}}), "Deploymnet")
	assert.Error(t, prepareTabs([]*Tab{{Name: "HTTP"}}))
	assert.Error(t, prepareTabs([]*Tab{{Name: "HTTP", Rows: []*Row{{Graphs: []*Graph{{Title: "Requests"}}}}}}))
}
