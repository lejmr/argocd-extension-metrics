package server

import (
	"fmt"
	"regexp"
	"strings"
	"unicode"
)

// scopeIngress marks a row about the ingresses of a resource, not about its pods.
const scopeIngress = "ingress"

// matchesNothing selects no series: a name in Kubernetes never ends with a dash.
// An empty expression would select the series that do not have the label at all.
const matchesNothing = "none-"

// ingressSelectors turns "kind/namespace/name" items of ingresses and "namespace/name" or "namespace/name/port"
// items of the services behind them into the variables that find their requests:
//   - ingress-nginx labels its metrics with the namespace and name of the Ingress,
//   - Traefik with one name made of the service and its port, or of the IngressRoute and a hash of its rule.
func ingressSelectors(ingresses, services string) (map[string]string, error) {
	var namespaces, names, traefik, providers []string
	for _, ingress := range splitItems(ingresses) {
		parts := strings.Split(ingress, "/")
		if len(parts) != 3 || parts[1] == "" || parts[2] == "" {
			return nil, fmt.Errorf("invalid ingress %q, expected kind/namespace/name", ingress)
		}
		if strings.EqualFold(parts[0], "IngressRoute") {
			traefik = append(traefik, traefikName(parts[1], parts[2])+"-[0-9a-f]{20}@kubernetescrd")
			providers = append(providers, "crd")
			continue
		}
		providers = append(providers, "")
		namespaces = append(namespaces, regexp.QuoteMeta(parts[1]))
		names = append(names, regexp.QuoteMeta(parts[2]))
	}
	for _, service := range splitItems(services) {
		parts := strings.Split(service, "/")
		if len(parts) < 2 || len(parts) > 3 || parts[0] == "" || parts[1] == "" {
			return nil, fmt.Errorf("invalid service %q, expected namespace/name/port", service)
		}
		// without dashes, so "web" does not match "web-stage"
		port := "[a-z0-9]+"
		if len(parts) == 3 && parts[2] != "" {
			port = traefikName(parts[2])
		}
		traefik = append(traefik, traefikName(parts[0], parts[1])+"-"+port+"@kubernetes("+joinPatterns(providers)+")")
	}
	return map[string]string{
		"ingressNamespaces": patternsOrNothing(namespaces),
		"ingresses":         patternsOrNothing(names),
		"traefikServices":   patternsOrNothing(traefik),
	}, nil
}

func splitItems(list string) []string {
	if list == "" {
		return nil
	}
	return strings.Split(list, ",")
}

func patternsOrNothing(patterns []string) string {
	if len(patterns) == 0 {
		return matchesNothing
	}
	return joinPatterns(patterns)
}

// traefikName joins the parts the way Traefik does: everything but letters and digits becomes a dash.
func traefikName(parts ...string) string {
	fields := strings.FieldsFunc(strings.Join(parts, "-"), func(c rune) bool {
		return !unicode.IsLetter(c) && !unicode.IsNumber(c)
	})
	return strings.Join(fields, "-")
}

// requestRate selects the same counter of ingress-nginx and Traefik, per second and with the label "status".
// The class is the first digit of the status, or a dot for all of them.
func requestRate(nginxMetric, traefikMetric, class string) string {
	nginx := func(namespaceLabel string) string {
		return fmt.Sprintf(`rate(%s{%s=~"{{.ingressNamespaces}}",ingress=~"{{.ingresses}}",status=~"%s.*"}[{{.window}}])`,
			nginxMetric, namespaceLabel, class)
	}
	traefik := func(serviceLabel string) string {
		return fmt.Sprintf(`label_replace(rate(%s{%s=~"{{.traefikServices}}",code=~"%s.*"}[{{.window}}]),"status","$1","code","(.*)")`,
			traefikMetric, serviceLabel, class)
	}
	// Prometheus renames the labels of the controller when it adds the namespace and service that it scrapes
	return "(" + strings.Join([]string{
		nginx(`exported_namespace="",namespace`), nginx("exported_namespace"), traefik("service"), traefik("exported_service"),
	}, " or ") + ")"
}

// ingressRow shows the requests that came through ingress-nginx or Traefik.
func ingressRow() *Row {
	requests := func(class string) string {
		return requestRate("nginx_ingress_controller_requests", "traefik_service_requests_total", class)
	}
	all := requests(".")
	// zero when no request failed, nothing when there were no requests
	errorShare := func(class string) string {
		return fmt.Sprintf(`label_replace(100 * (sum(%s) or sum(%s) * 0) / (sum(%s) > 0),"status","%sxx","","")`,
			requests(class), all, all, class)
	}
	durations := requestRate("nginx_ingress_controller_request_duration_seconds_bucket",
		"traefik_service_request_duration_seconds_bucket", ".")
	quantile := func(name, value string) string {
		return fmt.Sprintf(`label_replace(histogram_quantile(%s, sum by (le) (%s)),"quantile","%s","","")`, value, durations, name)
	}
	return &Row{
		Name:  "ingress",
		Scope: scopeIngress,
		Graphs: []*Graph{
			{
				Name: "requests", Title: "Requests", GraphType: usageGraph, MetricName: "status", YAxisUnit: "req/s", ShowCount: true,
				QueryExpression: fmt.Sprintf(`sum by (status) (label_replace(%s,"status","${1}xx","status","(.).*"))`, all),
			},
			{
				Name: "errors", Title: "Errors", GraphType: usageGraph, MetricName: "status", YAxisUnit: "%",
				Description:     "Share of the requests that ended with an error",
				QueryExpression: errorShare("5") + " or " + errorShare("4"),
			},
			{
				Name: "duration", Title: "Response time", GraphType: usageGraph, MetricName: "quantile", YAxisUnit: "s",
				Description:     "p50: half of the requests was faster, p95: 95 % of them",
				QueryExpression: quantile("p50", "0.5") + " or " + quantile("p95", "0.95"),
			},
			{
				Name: "sent", Title: "Data sent", GraphType: usageGraph, MetricName: "status", YAxisUnit: "bytes/s",
				QueryExpression: fmt.Sprintf(`sum by (status) (label_replace(%s,"status","${1}xx","status","(.).*"))`,
					requestRate("nginx_ingress_controller_response_size_sum", "traefik_service_responses_bytes_total", ".")),
			},
		},
	}
}
