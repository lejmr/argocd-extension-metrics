package main

import (
	"context"
	"flag"
	"github.com/argoproj-labs/argocd-metric-ext-server/internal/logging"
	"github.com/argoproj-labs/argocd-metric-ext-server/internal/server"
)

func main() {
	var port int
	var enableTLS bool
	var prometheusAddress string
	flag.IntVar(&port, "port", 9003, "Listening Port")
	flag.BoolVar(&enableTLS, "enableTLS", true, "Run server with TLS (default true)")
	flag.StringVar(&prometheusAddress, "prometheus-address", "http://prometheus-operated.monitoring.svc.cluster.local:9090",
		"URL of Prometheus or of a server with the same API, unless the configuration has one")
	flag.Parse()
	logger := logging.NewLogger().Named("metric-server")
	ctx := context.Background()
	defer ctx.Done()

	metricsServer := server.NewO11yServer(logger, port, enableTLS, prometheusAddress)
	metricsServer.Run(ctx)
}
