import * as fs from "fs";
import * as path from "path";
import { expect, resource, test } from "./argocd";
import { FakePrometheus } from "./prometheus";

const dashboard = {
  rows: [
    {
      name: "pods",
      title: "Pods",
      graphs: [
        {
          name: "cpu",
          title: "CPU",
          graphType: "line",
          metricName: "pod",
          queryExpression: 'sum(rate(container_cpu_usage_seconds_total{pod=~"{{.name}}"}[5m])) by (pod)',
        },
      ],
    },
  ],
};
const config = { applications: [{ name: "default", default: true, defaultDashboard: dashboard }] };

const KINDS = ["Pod", "Deployment", "Rollout", "StatefulSet", "DaemonSet", "ReplicaSet", "CronJob", "Job"];

for (const kind of KINDS) {
  test(`a ${kind} has the Metrics tab with its graph`, async ({ argocd, page }) => {
    const cpu = (pod: string) => ({ metric: "container_cpu_usage_seconds_total", labels: { namespace: "shop", pod }, value: 0.1 });
    await argocd.start(new FakePrometheus([cpu("web-0"), cpu("web-1"), cpu("db-0")]), config);

    expect(await argocd.open(resource(kind, "web"))).toEqual(["Metrics"]);

    await expect(page.getByText("Pods", { exact: true })).toBeVisible();
    // one line for every pod of the resource
    await expect(page.locator(".recharts-line")).toHaveCount(2);
  });
}

test("a resource without pods has no Metrics tab", async ({ argocd }) => {
  await argocd.start(new FakePrometheus(), config);

  expect(await argocd.open(resource("ConfigMap", "web"))).toEqual([]);
});

test("the example configuration has graphs for every kind", async ({ argocd, page }) => {
  const manifest = fs.readFileSync(path.join(__dirname, "../../../../../manifests/example-configmap.yaml"), "utf8");
  const { applications } = JSON.parse(manifest.split("config.json: |")[1]).prometheus;
  await argocd.start(new FakePrometheus(), { applications });

  for (const kind of KINDS) {
    await argocd.open(resource(kind, "web"));
    await expect(page.getByText("Pods", { exact: true }), kind).toBeVisible();
  }
});
