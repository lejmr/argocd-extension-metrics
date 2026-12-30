package server

import (
	"fmt"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	v1 "github.com/prometheus/client_golang/api/prometheus/v1"
)

// The random parts that Kubernetes puts into pod names: the ReplicaSet hash and the pod suffix.
// They use only these characters, so "web" does not match the pods of "web-stage".
const randomChars = "[bcdfghjklmnpqrstvwxz2456789]"

var podSuffixes = map[string]string{
	"deployment":  "-" + randomChars + "{5,10}-" + randomChars + "{5}",
	"rollout":     "-" + randomChars + "{5,10}-" + randomChars + "{5}",
	"replicaset":  "-" + randomChars + "{5}",
	"statefulset": "-[0-9]+",
	"daemonset":   "-" + randomChars + "{5}",
	"cronjob":     "-[0-9]+-" + randomChars + "{5}",
	"job":         "-" + randomChars + "{5}",
	"pod":         "",
}

// Prometheus refuses a range query that returns more points per series.
const maxPoints = 11000

// podSelectors turns "kind/namespace/name" items, separated by commas, into two regular expressions:
// one for the namespaces and one for the names of the pods, including the pods that are already gone.
func podSelectors(workloads string) (namespaces string, pods string, err error) {
	var namespacePatterns, podPatterns []string
	for _, workload := range strings.Split(workloads, ",") {
		parts := strings.Split(workload, "/")
		if len(parts) != 3 || parts[1] == "" || parts[2] == "" {
			return "", "", fmt.Errorf("invalid workload %q, expected kind/namespace/name", workload)
		}
		suffix, ok := podSuffixes[strings.ToLower(parts[0])]
		if !ok {
			return "", "", fmt.Errorf("unsupported workload kind %q", parts[0])
		}
		namespacePatterns = append(namespacePatterns, regexp.QuoteMeta(parts[1]))
		podPatterns = append(podPatterns, regexp.QuoteMeta(parts[2])+suffix)
	}
	return joinPatterns(namespacePatterns), joinPatterns(podPatterns), nil
}

func joinPatterns(patterns []string) string {
	slices.Sort(patterns)
	return strings.Join(slices.Compact(patterns), "|")
}

// queryVariables returns the variables for the query templates. Their values come from the browser,
// so they are escaped to stay inside the quotes of a PromQL string.
func queryVariables(query url.Values) (map[string]string, error) {
	variables := make(map[string]string, len(query)+2)
	for key, values := range query {
		variables[key] = strings.Join(values, ",")
	}
	// computed below, a client must not set them
	for _, key := range []string{"namespaces", "pods", "step", "stepSeconds", "window", "windowSeconds"} {
		delete(variables, key)
	}
	if workloads := query.Get("workloads"); workloads != "" {
		namespaces, pods, err := podSelectors(workloads)
		if err != nil {
			return nil, err
		}
		variables["namespaces"], variables["pods"] = namespaces, pods
	}
	for key, value := range variables {
		quoted := strconv.Quote(value)
		variables[key] = quoted[1 : len(quoted)-1]
	}
	// These two stand outside of quotes in a query, so only a duration is let through.
	for _, key := range []string{"step", "window"} {
		if value := query.Get(key); value != "" {
			duration, err := time.ParseDuration(value)
			if err != nil || duration < time.Second {
				return nil, fmt.Errorf("invalid %s %q", key, value)
			}
			variables[key] = fmt.Sprintf("%ds", int(duration.Seconds()))
			variables[key+"Seconds"] = strconv.Itoa(int(duration.Seconds()))
		}
	}
	return variables, nil
}

// queryRange returns the last duration up to now in steps of one minute. A client that asks for
// its own step gets the points aligned to it, so the charts of one page share the same times.
func queryRange(query url.Values, duration time.Duration, now time.Time) (v1.Range, error) {
	if query.Get("step") == "" {
		return v1.Range{Start: now.Add(-duration), End: now, Step: time.Minute}, nil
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
