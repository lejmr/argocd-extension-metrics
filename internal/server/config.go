package server

import (
	"github.com/prometheus/common/config"
	"github.com/prometheus/common/model"
)

type Threshold struct {
	Key             string `json:"key"`
	Name            string `json:"name"`
	Color           string `json:"color"`
	Value           string `json:"value"`
	Unit            string `json:"unit"`
	QueryExpression string `json:"queryExpression"`
}

type Graph struct {
	Name            string      `json:"name"`
	Title           string      `json:"title"`
	Description     string      `json:"description"`
	GraphType       string      `json:"graphType"`
	MetricName      string      `json:"metricName"`
	ColorSchemes    []string    `json:"colorSchemes"`
	Thresholds      []Threshold `json:"thresholds"`
	QueryExpression string      `json:"queryExpression"`
	// TotalQueryExpression is used instead of QueryExpression when the user wants one sum of all pods.
	TotalQueryExpression string `json:"totalQueryExpression,omitempty"`
	// Resource is "cpu" or "memory" for a usage graph that shows the requests and limits of the workload.
	Resource string `json:"resource,omitempty"`
	// ShowCount adds the number of events in the whole interval to a usage graph of a rate per second.
	ShowCount     bool   `json:"showCount,omitempty"`
	YAxisUnit     string `json:"yAxisUnit"`
	ValueRounding int    `json:"valueRounding"`
}

type Row struct {
	Name  string `json:"name"`
	Title string `json:"title"`
	Tab   string `json:"tab"`
	// Scope is "ingress" or "volumes" for a row about the ingresses or volumes of a resource instead of its pods.
	Scope  string   `json:"scope,omitempty"`
	Graphs []*Graph `json:"graphs"`
}

func (r *Row) getGraph(name string) *Graph {
	for _, graph := range r.Graphs {
		if graph.Name == name {
			return graph
		}
	}
	return nil
}

type Dashboard struct {
	Name         string   `json:"name"`
	GroupKind    string   `json:"groupKind"`
	RefreshRate  string   `json:"refreshRate"`
	Tabs         []string `json:"tabs"`
	Rows         []*Row   `json:"rows"`
	ProviderType string   `json:"providerType"`
	Intervals    []string `json:"intervals"`
}

func (d *Dashboard) getRow(name string) *Row {
	for _, row := range d.Rows {
		if row.Name == name {
			return row
		}
	}
	return nil
}

type Application struct {
	Name             string       `json:"name"`
	Default          bool         `json:"default"`
	DefaultDashboard *Dashboard   `json:"defaultDashboard"`
	Dashboards       []*Dashboard `json:"dashboards"`
}

func hasPodsOfItsOwn(groupKind string) bool {
	_, ok := podNames[groupKind]
	return ok
}

func (a Application) getDashBoard(groupKind string) *Dashboard {
	for _, dash := range a.Dashboards {
		if dash.GroupKind == groupKind {
			return dash
		}
	}
	if !hasPodsOfItsOwn(groupKind) {
		// a default dashboard is written for the pods of one resource
		return nil
	}
	return a.DefaultDashboard
}

type provider struct {
	Name      string           `json:"name"`
	Address   string           `json:"address"`
	Default   bool             `json:"default"`
	TLSConfig config.TLSConfig `json:"TLSConfig"`
	// ScrapeInterval is how often Prometheus reads the metrics, 30s when it is not set.
	ScrapeInterval model.Duration `json:"scrapeInterval"`
	// VictoriaMetrics allows the functions that Prometheus does not have.
	VictoriaMetrics bool `json:"victoriaMetrics"`
}

type MetricsConfigProvider struct {
	Applications []Application `json:"applications"`
	Provider     provider      `json:"provider"`
	// Tabs are added to the dashboards, only with Prometheus.
	Tabs []*Tab `json:"tabs"`
}

func (p *MetricsConfigProvider) getApp(name string) *Application {
	var defaultApp Application
	for _, app := range p.Applications {
		if app.Name == name {
			return &app
		}
		if app.Default {
			defaultApp = app
		}
	}
	return &defaultApp
}

type O11yConfig struct {
	Prometheus *MetricsConfigProvider `json:"prometheus"`
	Wavefront  *MetricsConfigProvider `json:"wavefront"`
}
