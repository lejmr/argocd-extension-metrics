package server

import (
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"time"

	v1 "github.com/prometheus/client_golang/api/prometheus/v1"
	"github.com/prometheus/common/model"
)

const (
	defaultStep           = time.Minute
	defaultScrapeInterval = 30 * time.Second
	minWindow             = 2 * time.Minute
	// Prometheus refuses a range query that returns more points per series.
	maxPoints = 11000
)

// parseDuration accepts what Go does and also days and weeks, such as "7d".
func parseDuration(value string) (time.Duration, error) {
	if duration, err := time.ParseDuration(value); err == nil {
		return duration, nil
	}
	duration, err := model.ParseDuration(value)
	return time.Duration(duration), err
}

// queryParameters returns the parameters of the URL and, for a POST, of the form in the body. The UI sends
// the workloads of a large application there, because proxies do not accept a URL of any length.
func queryParameters(request *http.Request) (url.Values, error) {
	parameters := request.URL.Query()
	if request.Method != http.MethodPost {
		return parameters, nil
	}
	if err := request.ParseForm(); err != nil {
		return nil, fmt.Errorf("invalid form: %w", err)
	}
	for key, values := range request.PostForm {
		// the application and project in the URL were checked against the headers
		if !parameters.Has(key) {
			parameters[key] = values
		}
	}
	return parameters, nil
}

// queryRange returns the last duration up to now in steps of one minute. A client that asks for
// its own step gets the points aligned to it, so the charts of one page share the same times.
func queryRange(query url.Values, duration time.Duration, now time.Time) (v1.Range, error) {
	if query.Get("step") == "" {
		return v1.Range{Start: now.Add(-duration), End: now, Step: defaultStep}, nil
	}
	step, err := time.ParseDuration(query.Get("step"))
	if err != nil || step < time.Second {
		return v1.Range{}, fmt.Errorf("invalid step %q", query.Get("step"))
	}
	if duration/step >= maxPoints {
		return v1.Range{}, fmt.Errorf("step %s is too short for %s", step, duration)
	}
	end := now
	if value := query.Get("end"); value != "" {
		seconds, err := strconv.ParseInt(value, 10, 64)
		if err != nil {
			return v1.Range{}, fmt.Errorf("invalid end %q", value)
		}
		end = time.Unix(seconds, 0)
	}
	end = end.Truncate(step)
	return v1.Range{Start: end.Add(-duration), End: end, Step: step}, nil
}

// addResolution adds {{.step}} and {{.window}} to the variables of a query, also as a number of seconds.
// The window for increase() and rate() has no gaps between the points and holds at least four samples.
func addResolution(variables map[string]string, step time.Duration, scrapeInterval model.Duration) {
	scrape := time.Duration(scrapeInterval)
	if scrape <= 0 {
		scrape = defaultScrapeInterval
	}
	window := max(step, 4*scrape, minWindow)
	for name, value := range map[string]time.Duration{"step": step, "window": window} {
		seconds := strconv.Itoa(int(value.Seconds()))
		variables[name] = seconds + "s"
		variables[name+"Seconds"] = seconds
	}
}
