package server

import (
	"fmt"
	"slices"
	"strings"
)

// Tab is a group of rows that is added to the dashboards of some kinds, next to what they already show.
type Tab struct {
	Name string `json:"name"`
	// Kinds are lowercase; a tab without them is added to every kind.
	Kinds []string `json:"kinds"`
	Rows  []*Row   `json:"rows"`
}

func (t *Tab) appliesTo(groupKind string) bool {
	return len(t.Kinds) == 0 || slices.Contains(t.Kinds, groupKind)
}

// prepareTabs checks the configured tabs and fills in what a user does not have to write.
func prepareTabs(tabs []*Tab) error {
	for i, tab := range tabs {
		if tab.Name == "" || len(tab.Rows) == 0 {
			return fmt.Errorf("tab %d needs a name and rows", i+1)
		}
		for k, kind := range tab.Kinds {
			tab.Kinds[k] = strings.ToLower(kind)
			if builtinDashboard(tab.Kinds[k]) == nil {
				return fmt.Errorf("tab %q: the UI extension is not on the page of the kind %q", tab.Name, kind)
			}
		}
		for j, row := range tab.Rows {
			// the names are only a path to the query, so they must not meet those of another tab
			row.Name = fmt.Sprintf("tab%d-row%d", i+1, j+1)
			for k, graph := range row.Graphs {
				if graph.QueryExpression == "" {
					return fmt.Errorf("tab %q: graph %q has no queryExpression", tab.Name, graph.Title)
				}
				graph.Name = fmt.Sprintf("graph%d", k+1)
				if graph.GraphType == "" {
					graph.GraphType = usageGraph
				}
			}
		}
	}
	return nil
}

// withTabs returns the dashboard together with the tabs for its kind. The dashboard may be nil.
func withTabs(dash *Dashboard, groupKind string, tabs []*Tab) *Dashboard {
	var added []*Tab
	for _, tab := range tabs {
		if tab.appliesTo(groupKind) {
			added = append(added, tab)
		}
	}
	if len(added) == 0 {
		return dash
	}
	result := Dashboard{GroupKind: groupKind, Intervals: builtinIntervals}
	if dash != nil {
		result = *dash
		result.Tabs = slices.Clone(dash.Tabs)
		result.Rows = slices.Clone(dash.Rows)
		if len(dash.Tabs) == 0 {
			name := resourcesTab
			if len(dash.Rows) > 0 && dash.Rows[0].Scope == scopeIngress {
				name = ingressTab
			}
			result.Tabs, result.Rows = inTab(name, dash.Rows)
		}
	}
	for _, tab := range added {
		names, rows := inTab(tab.Name, tab.Rows)
		// a tab with the name of another one adds its rows to it
		if !slices.Contains(result.Tabs, tab.Name) {
			result.Tabs = append(result.Tabs, names...)
		}
		result.Rows = append(result.Rows, rows...)
	}
	return &result
}

func inTab(name string, rows []*Row) ([]string, []*Row) {
	copies := make([]*Row, len(rows))
	for i, row := range rows {
		copied := *row
		copied.Tab = name
		copies[i] = &copied
	}
	return []string{name}, copies
}
