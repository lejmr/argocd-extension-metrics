package server

import (
	"errors"
	"fmt"
	"maps"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// The random parts that Kubernetes puts into pod names: the ReplicaSet hash and the pod suffix.
// They use only these characters, so "web" does not match the pods of "web-stage".
const randomChars = "[bcdfghjklmnpqrstvwxz2456789]"

// Kubernetes cuts a name to 58 characters before it adds the five random ones of a pod
// (k8s.io/apiserver/pkg/storage/names), so a long name loses its end, the dash included.
const maxGeneratedName = 58

// podName describes the names of the pods of a workload.
type podName struct {
	// suffix follows the name of the workload
	suffix string
	// longest is the most characters that the suffix can have before its five random ones,
	// zero for names that are not generated and so not cut
	longest int
}

var podNames = map[string]podName{
	"deployment": {"-" + randomChars + "{1,10}-" + randomChars + "{5}", len("-7c9d8f6b5d-")},
	"rollout":    {"-" + randomChars + "{1,10}-" + randomChars + "{5}", len("-7c9d8f6b5d-")},
	"replicaset": {"-" + randomChars + "{5}", len("-")},
	"daemonset":  {"-" + randomChars + "{5}", len("-")},
	// an Indexed Job puts the index of the pod before the random part
	"cronjob":     {"-[0-9]+(-[0-9]+)?-" + randomChars + "{5}", len("-29384756-99999-")},
	"job":         {"(-[0-9]+)?-" + randomChars + "{5}", len("-99999-")},
	"statefulset": {"-[0-9]+", 0},
	"pod":         {"", 0},
}

// pattern matches the pods of the workload with this name.
func (p podName) pattern(name string) string {
	pattern := regexp.QuoteMeta(name) + p.suffix
	if p.longest == 0 || len(name)+p.longest <= maxGeneratedName {
		return pattern
	}
	// The name may be cut. All such names have the same length, and how much of the suffix is left is not known.
	kept := min(len(name), maxGeneratedName-p.longest)
	if !strings.Contains(p.suffix, "[0-9]") {
		// nothing but the end is cut
		kept = min(len(name), maxGeneratedName)
	}
	return pattern + "|" + regexp.QuoteMeta(name[:kept]) +
		fmt.Sprintf("[a-z0-9.-]{%d}", maxGeneratedName-kept) + randomChars + "{5}"
}

// podSelectors turns "kind/namespace/name" items, separated by commas, into two regular expressions:
// one for the namespaces and one for the names of the pods, including the pods that are already gone.
func podSelectors(workloads string) (namespaces string, pods string, err error) {
	var namespacePatterns, podPatterns []string
	for _, workload := range strings.Split(workloads, ",") {
		parts := strings.Split(workload, "/")
		if len(parts) != 3 || parts[1] == "" || parts[2] == "" {
			return "", "", fmt.Errorf("invalid workload %q, expected kind/namespace/name", workload)
		}
		names, ok := podNames[strings.ToLower(parts[0])]
		if !ok {
			return "", "", fmt.Errorf("unsupported workload kind %q", parts[0])
		}
		namespacePatterns = append(namespacePatterns, regexp.QuoteMeta(parts[1]))
		podPatterns = append(podPatterns, names.pattern(parts[2]))
	}
	return joinPatterns(namespacePatterns), joinPatterns(podPatterns), nil
}

func joinPatterns(patterns []string) string {
	slices.Sort(patterns)
	return strings.Join(slices.Compact(patterns), "|")
}

var usesPods = regexp.MustCompile(`\.(pods|namespaces)\b`)

// queryVariables returns the variables for the template of a query. Their values come from the browser,
// so they must stay inside the quotes of a PromQL string.
func queryVariables(query url.Values, expression string) (map[string]string, error) {
	variables := make(map[string]string, len(query)+2)
	for key, values := range query {
		variables[key] = strings.Join(values, ",")
		// A double quote is escaped below. The others cannot be escaped in every kind of string
		// that PromQL has, and nothing in Kubernetes has them in its name.
		if strings.ContainsAny(variables[key], "'`\n") {
			return nil, fmt.Errorf("invalid characters in %q", key)
		}
	}
	// computed below, a client must not set them
	for _, key := range []string{"namespaces", "pods", "ingressNamespaces", "traefikServices", "claimNamespaces"} {
		delete(variables, key)
	}
	if usesPods.MatchString(expression) {
		workloads := query.Get("workloads")
		if workloads == "" {
			return nil, errors.New("the query needs the pods, but the UI extension did not send any workload; is it older than the server?")
		}
		namespaces, pods, err := podSelectors(workloads)
		if err != nil {
			return nil, err
		}
		variables["namespaces"], variables["pods"] = namespaces, pods
	}
	selectors, err := ingressSelectors(query.Get("ingresses"), query.Get("services"))
	if err != nil {
		return nil, err
	}
	maps.Copy(variables, selectors)
	selectors, err = claimSelectors(query.Get("claims"))
	if err != nil {
		return nil, err
	}
	maps.Copy(variables, selectors)
	for key, value := range variables {
		quoted := strconv.Quote(value)
		variables[key] = quoted[1 : len(quoted)-1]
	}
	return variables, nil
}
