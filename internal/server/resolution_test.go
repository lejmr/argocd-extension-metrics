package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// the body must not replace what the server checked in the URL
func TestQueryParameters(t *testing.T) {
	request := httptest.NewRequest(http.MethodPost, "/?project=default", strings.NewReader("workloads=Pod/a/web&project=other"))
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	parameters, err := queryParameters(request)
	require.NoError(t, err)
	assert.Equal(t, "Pod/a/web", parameters.Get("workloads"))
	assert.Equal(t, []string{"default"}, parameters["project"])
}
