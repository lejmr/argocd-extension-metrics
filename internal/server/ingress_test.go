package server

import (
	"regexp"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestIngressSelectors(t *testing.T) {
	selectors, err := ingressSelectors("Ingress/a/shop,IngressRoute/a/api", "a/web/80,b/db,a/other/http-alt")
	require.NoError(t, err)
	assert.Equal(t, "a", selectors["ingressNamespaces"])
	assert.Equal(t, "shop", selectors["ingresses"])
	traefik := regexp.MustCompile("^(?:" + selectors["traefikServices"] + ")$")
	for _, name := range []string{"a-web-80@kubernetes", "a-web-80@kubernetescrd", "b-db-5432@kubernetes", "a-other-http-alt@kubernetes", "a-api-0123456789abcdef0123@kubernetescrd"} {
		assert.True(t, traefik.MatchString(name), name)
	}
	for _, name := range []string{"a-web-stage-80@kubernetes", "a-web-8080@kubernetes", "a-api-stage-0123456789abcdef0123@kubernetescrd", "b-db@file"} {
		assert.False(t, traefik.MatchString(name), name)
	}

	// the same service behind an IngressRoute is not counted for an Ingress
	selectors, err = ingressSelectors("Ingress/a/shop", "a/web/80")
	require.NoError(t, err)
	assert.Regexp(t, "^(?:"+selectors["traefikServices"]+")$", "a-web-80@kubernetes")
	assert.NotRegexp(t, "^(?:"+selectors["traefikServices"]+")$", "a-web-80@kubernetescrd")

	// an empty pattern would match the series without the label
	selectors, err = ingressSelectors("", "")
	require.NoError(t, err)
	for name, pattern := range selectors {
		assert.False(t, regexp.MustCompile("^(?:"+pattern+")$").MatchString(""), name)
	}
	for _, invalid := range [][2]string{{"shop", ""}, {"", "web"}, {"Ingress/a/", ""}} {
		_, err := ingressSelectors(invalid[0], invalid[1])
		assert.Error(t, err)
	}
}
