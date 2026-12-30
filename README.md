# ArgoCD Extension Metrics

The project introduces the ArgoCD extension to enable Metrics on Resource tab.
![](./docs/images/screenshot.png)

This extension is composed by 2 components:
- `argocd-metrics-server` is a backend service that queries and expose
  prometheus metrics to the UI extension
- UI extension render graphs based on metrics returned by the `argocd-metrics-server`

## Prerequisites

- Argo CD version 2.6+
- Prometheus

## Quick Start

### Install `argocd-metrics-server`

The `manifests` folder in this repo contains an example of how the
`argocd-metrics-server` can be installed.

```sh
git clone https://github.com/argoproj-labs/argocd-extension-metrics.git
cd argocd-extension-metrics
kustomize build ./manifests | kubectl apply -f -
```

There is nothing to configure: the CPU, memory, network and disk traffic of every pod, workload and application come from
the cAdvisor metrics that Prometheus reads from the kubelets. The server expects Prometheus at
`http://prometheus-operated.monitoring.svc.cluster.local:9090`. If yours is elsewhere, change
`-prometheus-address` in `manifests/deployment.yaml`. A server with the same API, such as VictoriaMetrics or Thanos, works, too.

This is a whole application, as one sum and by pod:

![Built-in dashboard of an application](./docs/images/application.png)

![Built-in dashboard of an application by pod](./docs/images/application-by-pod.png)

The metrics follow the owners of the objects that Argo CD knows: a volume counts for its pod, the pod for its workload,
and the workload for the application.

![Disk and volumes of a StatefulSet](./docs/images/disk.png)

A resource with a PersistentVolumeClaim, and the claim itself, also show how full its volumes are. It needs Prometheus to scrape
`/metrics` of the kubelets, as the Prometheus operator does. The kubelet measures the volumes of most storage drivers, but
not those of the type `hostPath`; they have no data here.

An Ingress, a Traefik IngressRoute and an application that has one of them also show an **Ingress** tab with the number of requests,
the share of errors, the response time and the data sent. It needs Prometheus to scrape ingress-nginx or Traefik.

- Traefik counts requests by service, so two ingresses in front of the same service show the same numbers.
  An application shows its ingresses and its services.
- Traefik joins the namespace, name and port with dashes, so the service `b` in the namespace `a-c` cannot be told from `c-b` in `a`.
  Only the default names are known, and the requests of a default backend of an Ingress without rules are not shown.
- The number of requests is approximate. Prometheus does not see how a counter started, so the first request
  with a new status is missing.

![Metrics of an Ingress](./docs/images/ingress.png)

![Ingress tab of an application](./docs/images/application-ingress.png)

### Install UI extension

The extension and the server belong together: install both from the same release. An older extension does not know
the built-in dashboards.

The UI extension needs to be installed by mounting the React component
in Argo CD API server. This process can be automated by using the
[argocd-extension-installer][1]. This installation method will run an
init container that will download, extract and place the file in the
correct location.

The yaml file below is an example of how to define a kustomize patch
to install this UI extension:

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: argocd-server
spec:
  template:
    spec:
      initContainers:
        - name: extension-metrics
          image: quay.io/argoprojlabs/argocd-extension-installer:v0.0.1
          env:
          - name: EXTENSION_URL
            value: https://github.com/argoproj-labs/argocd-extension-metrics/releases/download/v1.0.0/extension.tar.gz
          - name: EXTENSION_CHECKSUM_URL
            value: https://github.com/argoproj-labs/argocd-extension-metrics/releases/download/v1.0.0/extension_checksums.txt
          volumeMounts:
            - name: extensions
              mountPath: /tmp/extensions/
          securityContext:
            runAsUser: 1000
            allowPrivilegeEscalation: false
      containers:
        - name: argocd-server
          volumeMounts:
            - name: extensions
              mountPath: /tmp/extensions/
      volumes:
        - name: extensions
          emptyDir: {}
```

### Enabling the Metrics extension in Argo CD

Argo CD needs to have the proxy extension feature enabled for the
metrics extension to work. In order to do so add the following entry
in the `argocd-cmd-params-cm`:

```yaml
server.enable.proxy.extension: "true"
```

The metrics extension needs to be authorized in Argo CD API server. To
enable it for all users add the following entry in `argocd-rbac-cm`:

```yaml
policy.csv: |-
  p, role:readonly, extensions, invoke, metrics, allow
```

> [!IMPORTANT]
> Make sure to assign a proper role to the extension policy if you
> want to restrict users.

Finally Argo CD needs to be configured so it knows how to reach the
metrics server. In order to do so, add the following section in the
`argocd-cm`.

```yaml
extension.config: |-
  extensions:
    - name: metrics
      backend:
        services:
          - url: <METRICS_SERVER_URL>
```

> [!NOTE]
> Make sure to change the `METRICS_SERVER_URL` to the URL
> where argocd-metrics-server is configured. The metrics server URL
> needs to be reacheable by the Argo CD API server.

## Configuration

To replace the built-in dashboard of a kind with your own, put it into `config.json` in the ConfigMap `argocd-metrics-server-configmap`; `manifests/example-configmap.yaml` is an example. A graph shows "Metric unavailable" when its query does not match anything in Prometheus.

```json
{
  "prometheus": {
    "applications": [
      {
        "name": "default",
        "default": true,
        "dashboards": [
          {
            "groupKind": "pod",
            "tabs": ["Golden Signal"],
            "rows": [
              {
                "name": "cpu",
                "title": "CPU",
                "tab": "Golden Signal",
                "graphs": [
                  {
                    "name": "pod_cpu",
                    "title": "CPU",
                    "graphType": "line",
                    "metricName": "pod",
                    "queryExpression": "sum(rate(container_cpu_usage_seconds_total{namespace=~\"{{.namespaces}}\", pod=~\"{{.pods}}\"}[5m])) by (pod)"
                  }
                ]
              }
            ]
          }
        ]
      }
    ],
    "provider": {
      "name": "default",
      "default": true,
      "address": "http://prometheus-operated.monitoring.svc.cluster.local:9090"
    }
  }
}
```

- `applications[].name` is an Argo CD application name. The entry with `"default": true` is used for every application that does not have its own entry.
- `groupKind` selects the resource page. Use `pod`, `deployment`, `rollout`, `statefulset`, `daemonset`, `replicaset`, `cronjob`, `job`, `persistentvolumeclaim`, `ingress`, `ingressroute`, or `application`. Those are the only kinds the UI extension registers, and the value must be lowercase. `defaultDashboard`, next to `dashboards`, is used for the kinds that have no dashboard of their own, but not for `application`, `persistentvolumeclaim`, `ingress` and `ingressroute`. Without both, a kind keeps its built-in dashboard.
- `tabs` lists the tab names. Each row's `tab` must be one of them.
- `graphType` is `line`, `pie`, `anomaly`, or `usage`. See [Usage graphs](#usage-graphs) for the last one.
- `metricName` is the Prometheus label used as the graph legend. Set it to the label in the query's `by (...)`.
- `queryExpression` is PromQL. `{{.name}}`, `{{.namespace}}`, `{{.application_name}}`, `{{.project}}`, and `{{.duration}}` are filled in from the resource being viewed. `{{.name}}` is the resource name plus `.*`. `{{.pods}}` and `{{.namespaces}}` are regular expressions that match only the pods of the resource, including the ones that are already gone: the pods of `web-stage` do not show up under `web`. Use them instead of `{{.name}}` for metrics with a `pod` label. They follow the names that Kubernetes gives to pods, they do not ask Argo CD: with workloads from several namespaces, a pod with a matching name in any of these namespaces counts. A value from the browser must not contain `'` or a backtick.
- `provider.address` is the Prometheus URL reachable from the metrics server. Without it, `-prometheus-address` is used.
- `provider.victoriaMetrics` is optional. With `true` the built-in graphs of jobs use a function of VictoriaMetrics that needs less memory. Set it when they end with an error about the memory; Prometheus would refuse such a query. A kubelet that is scraped at two endpoints counts twice there.

A StatefulSet with such a dashboard for the CPU and memory:

![Metrics tab of a StatefulSet](./docs/images/statefulset.png)

The Deployment `web` with `{{.name}}` in the queries, together with a pod of `web-stage`:

![Pods selected by the name](./docs/images/pods-by-name.png)

The same with `{{.namespaces}}` and `{{.pods}}`:

![The exact pods of the Deployment](./docs/images/exact-pods.png)

The server reads `config.json` once at startup. After editing the ConfigMap, roll the server:

```sh
kubectl rollout restart deployment/argocd-metrics-server
```

### Your own tabs

`tabs` adds more tabs next to the built-in one, for example for the metrics of your framework or message queue.
This is a complete `config.json`:

```json
{
  "prometheus": {
    "tabs": [
      {
        "name": "HTTP server",
        "kinds": ["deployment", "application"],
        "rows": [
          {
            "graphs": [
              {
                "title": "Requests",
                "metricName": "status",
                "yAxisUnit": "req/s",
                "queryExpression": "sum by (status) (rate(http_server_requests_seconds_count{namespace=~\"{{.namespaces}}\",pod=~\"{{.pods}}\"}[{{.window}}]))"
              }
            ]
          }
        ]
      }
    ]
  }
}
```

A tab like this, here with a second graph:

![Own tab next to the built-in one](./docs/images/own-tab.png)

- `kinds` are the same values as `groupKind`. Without them the tab is shown everywhere.
- A tab with the name of another one, also of the built-in `Resources`, adds its rows to it.
- A graph is a [usage graph](#usage-graphs) unless it has another `graphType`.
- `title` of a row is optional.
- With `"scope": "ingress"` a row is about the ingresses of the resource. Its queries can use `{{.ingressNamespaces}}` and `{{.ingresses}}` for the labels of ingress-nginx, and `{{.traefikServices}}` for the label `service` of Traefik. The Prometheus operator renames `namespace` and `service` of the controllers to `exported_namespace` and `exported_service`.
- With `"scope": "volumes"` a row is about the volumes of the resource. Its queries can use `{{.claimNamespaces}}` and `{{.claims}}` for the labels `namespace` and `persistentvolumeclaim`.

### Usage graphs

A row whose graphs all have `"graphType": "usage"` shows a workload or the whole application, as one sum
(**Total**) or **By pod**, with a table of the current, average and maximum values. Pods that are already gone,
for example from an older ReplicaSet, are included.

![Usage graphs of a Deployment as one sum](./docs/images/usage-total.png)

![Usage graphs of a Deployment by pod](./docs/images/usage-by-pod.png)

```json
{
  "name": "cpu",
  "title": "CPU",
  "graphType": "usage",
  "metricName": "pod",
  "yAxisUnit": "cores",
  "resource": "cpu",
  "queryExpression": "sum by (pod) (rate(container_cpu_usage_seconds_total{namespace=~\"{{.namespaces}}\",pod=~\"{{.pods}}\",container!=\"\"}[{{.window}}]))",
  "totalQueryExpression": "sum(rate(container_cpu_usage_seconds_total{namespace=~\"{{.namespaces}}\",pod=~\"{{.pods}}\",container!=\"\"}[{{.window}}]))"
}
```

- `totalQueryExpression` is the query of the **Total** view. Without it there is only the view by pod.
- `resource` is `cpu` or `memory`. It adds the requests and limits from the manifest of the workload. The runs of a CronJob or Job come one after another, so the **Total** of their memory should be the largest pod (`max`), not a sum; the graph names it so.
- `thresholds`, `colorSchemes` and `valueRounding` are only for the other types of graphs.
- `yAxisUnit` is `cores`, `bytes`, `bytes/s` or `s`; the values are scaled to a readable unit. Anything else is written after the number.
- `showCount` adds a column with the number of events in the whole interval to a graph of a rate per second.

Besides `{{.namespaces}}` and `{{.pods}}`, their queries can use:

- `{{.step}}` is the distance of two points. `{{.window}}` is a range for `rate()` or `increase()` that has no gaps between the points and holds at least four samples; set `provider.scrapeInterval` if Prometheus does not scrape every `30s`. `{{.stepSeconds}}` and `{{.windowSeconds}}` are the same as numbers.
- `{{.batch}}` is `true` for a CronJob, a Job and their pods, so a query can use `{{if .batch}}…{{else}}…{{end}}`.
- `{{.victoriaMetrics}}` is `true` with `provider.victoriaMetrics`, so a query can use the functions that only MetricsQL has.

A CronJob that runs every five minutes, over seven days, from a VictoriaMetrics with 32 MiB of memory and this setting:

![A frequent CronJob over seven days](./docs/images/cronjob.png)

## Contributing

- `make test` runs the tests of the server, and the built-in queries in the query engine of Prometheus (`test/promql`).
- `yarn build && yarn test` in `extensions/resource-metrics/resource-metrics-extention/ui` checks in a browser what the Metrics tab shows. The UI and the server are real, Prometheus is a fake with a few series. Run `yarn playwright install chromium` before the first time.

[1]: https://github.com/argoproj-labs/argocd-extension-installer
