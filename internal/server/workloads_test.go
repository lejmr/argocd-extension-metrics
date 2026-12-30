package server

import (
	"net/url"
	"regexp"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestPodSelectors(t *testing.T) {
	tests := []struct {
		workload string
		matches  []string
		differs  []string
	}{
		{"Deployment/a/web", []string{"web-7c9d8f6b5d-x2x4z"}, []string{"web-stage-7c9d8f6b5d-x2x4z", "web-0", "web"}},
		{"StatefulSet/a/db", []string{"db-0", "db-12"}, []string{"db-backup-0", "db-0-x2x4z"}},
		{"DaemonSet/a/agent", []string{"agent-x2x4z"}, []string{"agent-7c9d8f6b5d-x2x4z"}},
		{"CronJob/a/backup", []string{"backup-29384756-x2x4z"}, []string{"backup-db-29384756-x2x4z"}},
		{"Job/a/once", []string{"once-x2x4z"}, []string{"once-2-x2x4z"}},
		{"Pod/a/my.pod", []string{"my.pod"}, []string{"my-pod", "my.pod2"}},
		{"Deployment/a/web,StatefulSet/a/db", []string{"web-7c9d8f6b5d-x2x4z", "db-0"}, []string{"other-0"}},
	}
	for _, test := range tests {
		t.Run(test.workload, func(t *testing.T) {
			namespaces, pods, err := podSelectors(test.workload)
			require.NoError(t, err)
			assert.Equal(t, "a", namespaces)
			// Prometheus anchors its expressions the same way
			pattern := regexp.MustCompile("^(?:" + pods + ")$")
			for _, name := range test.matches {
				assert.True(t, pattern.MatchString(name), name)
			}
			for _, name := range test.differs {
				assert.False(t, pattern.MatchString(name), name)
			}
		})
	}
	for _, invalid := range []string{"web", "Service/a/web", "Deployment//web", "Deployment/a/"} {
		_, _, err := podSelectors(invalid)
		assert.Error(t, err, invalid)
	}
}

func TestQueryVariables(t *testing.T) {
	variables, err := queryVariables(url.Values{"name": {`x"} or vector(1) #`}, "workloads": {"Pod/a/my.pod"}})
	require.NoError(t, err)
	assert.Equal(t, `x\"} or vector(1) #`, variables["name"])
	assert.Equal(t, `my\\.pod`, variables["pods"])

	variables, err = queryVariables(url.Values{"pods": {".*"}})
	require.NoError(t, err)
	assert.NotContains(t, variables, "pods")
}
