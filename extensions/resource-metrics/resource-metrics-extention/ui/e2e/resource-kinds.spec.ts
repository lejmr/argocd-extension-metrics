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

for (const kind of ["Pod", "Deployment", "Rollout", "StatefulSet", "DaemonSet", "ReplicaSet", "CronJob", "Job"]) {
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
