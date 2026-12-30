package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/prometheus/client_golang/api"
	v1 "github.com/prometheus/client_golang/api/prometheus/v1"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDetectVictoriaMetrics(t *testing.T) {
	const (
		success = `{"status":"success","data":{"resultType":"vector","result":[]}}`
		badData = `{"status":"error","errorType":"bad_data","error":"unknown function"}`
	)
	status, body, calls := http.StatusServiceUnavailable, "", 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls++
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	defer server.Close()
	client, err := api.NewClient(api.Config{Address: server.URL})
	require.NoError(t, err)
	detect := func(vm *victoriaMetrics) bool { return vm.detect(context.Background(), v1.NewAPI(client)) }

	// an outage is not an answer
	var vm victoriaMetrics
	assert.False(t, detect(&vm))
	status, body = http.StatusOK, success
	assert.True(t, detect(&vm))

	var prometheus victoriaMetrics
	status, body = http.StatusBadRequest, badData
	assert.False(t, detect(&prometheus))
	calls = 0
	assert.False(t, detect(&prometheus))
	assert.True(t, detect(&vm))
	assert.Zero(t, calls, "the answer is remembered")
}
