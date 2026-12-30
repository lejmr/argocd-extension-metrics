package server

import (
	"context"
	"errors"
	"sync"
	"time"

	v1 "github.com/prometheus/client_golang/api/prometheus/v1"
)

const detectTimeout = 5 * time.Second

// victoriaMetrics finds out whether the server behind the Prometheus API is VictoriaMetrics. It has increase_pure(),
// which counts a run of a job from zero and needs far less memory than the same thing in plain PromQL.
type victoriaMetrics struct {
	mu       sync.Mutex
	known    bool
	detected bool
}

func (vm *victoriaMetrics) detect(ctx context.Context, api v1.API) bool {
	vm.mu.Lock()
	defer vm.mu.Unlock()
	if vm.known {
		return vm.detected
	}
	ctx, cancel := context.WithTimeout(ctx, detectTimeout)
	defer cancel()
	_, _, _, err := api.Query(ctx, "increase_pure(up[1m])", time.Now())
	var apiError *v1.Error
	switch {
	case err == nil:
		vm.known, vm.detected = true, true
	case errors.As(err, &apiError) && apiError.Type == v1.ErrBadData:
		// unknown function
		vm.known = true
	}
	// after any other error, such as a refused connection, the next query tries again
	return vm.detected
}
