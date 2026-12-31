package promql

import (
	"net/url"
	"testing"
	"time"
)

const (
	requests = "ingress/graphs/requests"
	failed   = "ingress/graphs/errors"
	duration = "ingress/graphs/duration"
	sent     = "ingress/graphs/sent"
	end      = 20 * time.Minute
)

func through(ingresses, services string) url.Values {
	return url.Values{"ingresses": {ingresses}, "services": {services}}
}

func TestTraefik(t *testing.T) {
	// two instances of Traefik, the operator renamed the label of one; other services and controllers must not count
	server := metricsServer(t, `load 30s
  traefik_service_requests_total{instance="1",service="a-web-80@kubernetes",code="200",method="GET"} 0+60x60
  traefik_service_requests_total{instance="1",service="a-web-80@kubernetes",code="204",method="PUT"} 0+30x60
  traefik_service_requests_total{instance="1",service="a-web-80@kubernetes",code="502",method="GET"} 0+15x60
  traefik_service_requests_total{instance="2",service="traefik",exported_service="a-web-80@kubernetes",code="200",method="GET"} 0+45x60
  traefik_service_requests_total{instance="1",service="a-web-stage-80@kubernetes",code="500",method="GET"} 0+900x60
  traefik_service_requests_total{instance="1",service="a-web-80@kubernetescrd",code="500",method="GET"} 0+900x60
  traefik_service_responses_bytes_total{instance="1",service="a-web-80@kubernetes",code="200",method="GET"} 0+3000x60
  traefik_service_request_duration_seconds_bucket{instance="1",service="a-web-80@kubernetes",code="200",le="0.1"} 0+90x60
  traefik_service_request_duration_seconds_bucket{instance="1",service="a-web-80@kubernetes",code="200",le="0.5"} 0+100x60
  traefik_service_request_duration_seconds_bucket{instance="1",service="a-web-80@kubernetes",code="200",le="+Inf"} 0+100x60
`)
	shop := through("Ingress/a/shop", "a/web/80")
	assertValues(t, map[string]float64{"2xx": 4.5, "5xx": 0.5}, at(t, server, "ingress", requests, "status", end, shop))
	assertValues(t, map[string]float64{"4xx": 0, "5xx": 10}, at(t, server, "ingress", failed, "status", end, shop))
	assertValues(t, map[string]float64{"p50": 0.1 * 50 / 90, "p95": 0.3}, at(t, server, "ingress", duration, "quantile", end, shop))
	assertValues(t, map[string]float64{"2xx": 100}, at(t, server, "ingress", sent, "status", end, shop))
	assertValues(t, map[string]float64{"5xx": 30}, at(t, server, "ingressroute", requests, "status", end, through("IngressRoute/a/api", "a/web/80")))
	assertValues(t, map[string]float64{}, at(t, server, "ingress", requests, "status", end, through("Ingress/a/none", "")))
	assertValues(t, map[string]float64{}, at(t, server, "ingress", failed, "status", end, through("Ingress/a/none", "")))
}

func TestIngressNginx(t *testing.T) {
	// The second controller is scraped by the operator: its own namespace is in "namespace". An ingress of
	// the same name next to the controller must not get the requests of the others.
	server := metricsServer(t, `load 30s
  nginx_ingress_controller_requests{namespace="a",ingress="shop",status="200"} 0+60x60
  nginx_ingress_controller_requests{namespace="nginx",exported_namespace="a",ingress="shop",status="404"} 0+30x60
  nginx_ingress_controller_requests{namespace="a",ingress="shop-stage",status="500"} 0+900x60
  nginx_ingress_controller_requests{namespace="b",ingress="shop",status="500"} 0+900x60
  nginx_ingress_controller_response_size_sum{namespace="a",ingress="shop",status="200"} 0+3000x60
`)
	shop := through("Ingress/a/shop", "a/web/80")
	assertValues(t, map[string]float64{"2xx": 2, "4xx": 1}, at(t, server, "ingress", requests, "status", end, shop))
	assertValues(t, map[string]float64{"4xx": 100. / 3, "5xx": 0}, at(t, server, "ingress", failed, "status", end, shop))
	assertValues(t, map[string]float64{"2xx": 100}, at(t, server, "ingress", sent, "status", end, shop))
	assertValues(t, map[string]float64{}, at(t, server, "ingress", requests, "status", end, through("Ingress/nginx/shop", "")))
}
