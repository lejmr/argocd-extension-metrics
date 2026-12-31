package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"text/template"
	"time"

	"github.com/prometheus/common/model"
	"go.uber.org/zap"

	"github.com/gin-gonic/gin"
	"github.com/prometheus/client_golang/api"
	v1 "github.com/prometheus/client_golang/api/prometheus/v1"
)

// ThresholdResponse represents the response format for a threshold.
type ThresholdResponse struct {
	Data  json.RawMessage `json:"data"`
	Key   string          `json:"key"`
	Name  string          `json:"name"`
	Color string          `json:"color"`
	Value string          `json:"value"`
	Unit  string          `json:"unit"`
}

// AggregatedResponse represents the final output response structure returned by execute function
type AggregatedResponse struct {
	Data       json.RawMessage     `json:"data"`
	Thresholds []ThresholdResponse `json:"thresholds,omitempty"`
}

type PrometheusProvider struct {
	logger   *zap.SugaredLogger
	provider v1.API
	config   *MetricsConfigProvider
}

func (pp *PrometheusProvider) getType() string {
	return PROMETHEUS_TYPE
}

// dashboard returns the configured dashboard, or the built-in one for a kind that has none,
// and the additional tabs of the kind.
func (pp *PrometheusProvider) dashboard(appName, groupKind string) *Dashboard {
	var dash *Dashboard
	if app := pp.config.getApp(appName); app != nil {
		dash = app.getDashBoard(groupKind)
	}
	if dash == nil {
		dash = builtinDashboard(groupKind)
	}
	return withTabs(dash, groupKind, pp.config.Tabs)
}

// getDashboard returns the dashboard configuration for the specified application
func (pp *PrometheusProvider) getDashboard(ctx *gin.Context) {
	dash := pp.dashboard(ctx.Param("application"), ctx.Param("groupkind"))
	if dash == nil {
		ctx.JSON(http.StatusBadRequest, "Requested/Default Dashboard not found")
		return
	}
	dash.ProviderType = pp.getType()
	ctx.JSON(http.StatusOK, dash)
}

func NewPrometheusProvider(prometheusConfig *MetricsConfigProvider, logger *zap.SugaredLogger) *PrometheusProvider {
	return &PrometheusProvider{config: prometheusConfig, logger: logger}
}

func (pp *PrometheusProvider) init() error {
	client, err := api.NewClient(api.Config{
		Address: pp.config.Provider.Address,
	})
	if err != nil {
		pp.logger.Errorf("Error creating client: %v\n", err)
		return err
	}
	pp.provider = v1.NewAPI(client)
	return nil
}

// executeGraphQuery executes a prometheus query and returns the result.
func executeGraphQuery(ctx *gin.Context, queryExpression string, query url.Values, duration time.Duration, pp *PrometheusProvider) (model.Value, v1.Warnings, error) {
	// a variable that the browser does not send is empty
	tmpl, err := template.New("query").Option("missingkey=zero").Parse(queryExpression)
	if err != nil {
		return nil, nil, fmt.Errorf("error parsing query template: %s", err)
	}

	variables, err := queryVariables(query, queryExpression)
	if err != nil {
		return nil, nil, err
	}
	r, err := queryRange(query, duration, time.Now())
	if err != nil {
		return nil, nil, err
	}
	addResolution(variables, r.Step, pp.config.Provider.ScrapeInterval)
	delete(variables, "victoriaMetrics")
	if pp.config.Provider.VictoriaMetrics {
		variables["victoriaMetrics"] = "true"
	}

	buf := new(bytes.Buffer)
	err = tmpl.Execute(buf, variables)
	if err != nil {
		return nil, nil, fmt.Errorf("error executing template: %s", err)
	}

	strQuery := buf.String()

	result, warnings, infos, err := pp.provider.QueryRange(ctx, strQuery, r)

	// Infos are informational notices from Prometheus (e.g. about query
	// behavior). They are not errors, so log them and continue.
	if len(infos) > 0 {
		pp.logger.Infow("prometheus query infos", "query", strQuery, "infos", infos)
	}

	if err != nil {
		return nil, warnings, fmt.Errorf("error querying prometheus: %s", err)
	}

	if len(warnings) > 0 {
		return result, warnings, fmt.Errorf("query warnings: %s", err)
	}

	return result, nil, nil
}

// execute handles the execution of a graph queryExpression and graph thresholds
func (pp *PrometheusProvider) execute(ctx *gin.Context) {
	app := ctx.Param("application")
	groupKind := ctx.Param("groupkind")
	rowName := ctx.Param("row")
	graphName := ctx.Param("graph")
	durationStr := ctx.Query("duration")
	if durationStr == "" {
		durationStr = "1h"
	}
	duration, err := parseDuration(durationStr)
	if err != nil {
		ctx.JSON(http.StatusBadRequest, "Invalid duration format :"+err.Error())
		return
	}

	env, err := queryParameters(ctx.Request)
	if err != nil {
		ctx.JSON(http.StatusBadRequest, err.Error())
		return
	}
	// it can stand outside of quotes, so only the value that was checked may get there
	env.Set("duration", durationStr)

	dashboard := pp.dashboard(app, groupKind)
	if dashboard == nil {
		ctx.JSON(http.StatusBadRequest, "Requested/Default Dashboard not found")
		return
	}
	row := dashboard.getRow(rowName)
	if row == nil {
		ctx.JSON(http.StatusBadRequest, "Requested Row not found")
		return
	}
	graph := row.getGraph(graphName)
	if graph != nil {

		var data AggregatedResponse
		queryExpression := graph.QueryExpression
		if ctx.Query("total") == "true" && graph.TotalQueryExpression != "" {
			queryExpression = graph.TotalQueryExpression
		}
		result, warnings, err := executeGraphQuery(ctx, queryExpression, env, duration, pp)

		if err != nil {
			ctx.JSON(http.StatusBadRequest, err.Error())
			return
		}
		if len(warnings) > 0 {
			warningMsg := fmt.Errorf("query warnings: %s", warnings)
			ctx.JSON(http.StatusBadRequest, warningMsg.Error())
			return
		}
		data.Data, err = json.Marshal(result)
		if err != nil {
			ctx.JSON(http.StatusBadRequest, fmt.Errorf("error marshaling the data: %s", err))
			return
		}
		var finalResultArr []ThresholdResponse
		if graph.Thresholds != nil {

			for _, threshold := range graph.Thresholds {
				var result model.Value
				var warnings v1.Warnings
				var err error

				//If threshold.value present, threshold.value gets executed else,threshold.queryExpression gets executed.
				if threshold.Value != "" {
					result, warnings, err = executeGraphQuery(ctx, threshold.Value, env, duration, pp)
				} else {
					result, warnings, err = executeGraphQuery(ctx, threshold.QueryExpression, env, duration, pp)
				}
				if err != nil {
					ctx.JSON(http.StatusBadRequest, err.Error())
					return
				}
				if len(warnings) > 0 {
					warningMsg := fmt.Errorf("query warnings: %s", warnings)
					ctx.JSON(http.StatusBadRequest, warningMsg.Error())
					return
				}
				var temp ThresholdResponse
				temp.Unit = threshold.Unit
				temp.Name = threshold.Name
				temp.Value = threshold.Value
				temp.Key = threshold.Key
				temp.Color = threshold.Color
				temp.Data, err = json.Marshal(result)
				if err != nil {
					ctx.JSON(http.StatusBadRequest, fmt.Errorf("error marshaling the threshold response: %s", err))
					return
				}

				finalResultArr = append(finalResultArr, temp)
			}
		}
		data.Thresholds = finalResultArr

		ctx.JSON(http.StatusOK, data)
		return
	}
}
