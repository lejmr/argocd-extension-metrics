package server

import (
	"net/url"
	"regexp"
	"strings"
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
		{"CronJob/a/backup", []string{"backup-29384756-x2x4z", "backup-29384756-3-x2x4z"}, []string{"backup-db-29384756-x2x4z"}},
		{"Job/a/once", []string{"once-x2x4z", "once-0-x2x4z"}, []string{"once-more-x2x4z"}},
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

// podNameOf does what Kubernetes does with the generateName of a pod.
func podNameOf(generateName string) string {
	return generateName[:min(len(generateName), 58)] + "x2x4z"
}

func TestLongNames(t *testing.T) {
	suffixes := map[string]string{
		"Deployment": "-7c9d8f6b5d-",
		"Rollout":    "-7c9d8f6b5d-",
		"ReplicaSet": "-",
		"DaemonSet":  "-",
		"CronJob":    "-29384756-",
		"Job":        "-",
	}
	for kind, suffix := range suffixes {
		for length := 40; length <= 63; length++ {
			name := strings.Repeat("n", length)
			_, pods, err := podSelectors(kind + "/a/" + name)
			require.NoError(t, err)
			pattern := regexp.MustCompile("^(?:" + pods + ")$")
			assert.True(t, pattern.MatchString(podNameOf(name+suffix)), "%s with %d characters", kind, length)
			assert.False(t, pattern.MatchString(podNameOf("m"+name[1:]+suffix)), "%s with %d characters", kind, length)
		}
	}
	// the index stays, the name before it is cut
	_, pods, err := podSelectors("Job/a/" + strings.Repeat("n", 60))
	require.NoError(t, err)
	assert.Regexp(t, "^(?:"+pods+")$", strings.Repeat("n", 55)+"-0-x2x4z")
}

func TestQueryVariables(t *testing.T) {
	const expression = `up{pod=~"{{.pods}}"}`
	variables, err := queryVariables(url.Values{"name": {`x"} or vector(1) #`}, "workloads": {"Pod/a/my.pod"}}, expression)
	require.NoError(t, err)
	assert.Equal(t, `x\"} or vector(1) #`, variables["name"])
	assert.Equal(t, `my\\.pod`, variables["pods"])

	// the client cannot set what the server computes
	variables, err = queryVariables(url.Values{"pods": {".*"}}, "up")
	require.NoError(t, err)
	assert.NotContains(t, variables, "pods")
	// an old UI extension does not send the workloads
	_, err = queryVariables(url.Values{"pods": {".*"}}, expression)
	assert.Error(t, err)
	// a query about something else works for every kind
	_, err = queryVariables(url.Values{"workloads": {"Service/a/web"}}, `up{namespace="{{.namespace}}"}`)
	assert.NoError(t, err)

	for _, value := range []string{"x'} or up{pod=~'.*", "x`} or up{pod=~`.*", "x\ny"} {
		_, err = queryVariables(url.Values{"name": {value}}, "up{pod=~'{{.name}}'}")
		assert.Error(t, err)
	}
}
