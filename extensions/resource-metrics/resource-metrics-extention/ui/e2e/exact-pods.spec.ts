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
          queryExpression:
            'sum(rate(container_cpu_usage_seconds_total{namespace=~"{{.namespaces}}", pod=~"{{.pods}}"}[5m])) by (pod)',
        },
      ],
    },
  ],
};
const config = { applications: [{ name: "default", default: true, defaultDashboard: dashboard }] };
const cpu = (pod: string, namespace = "shop") => ({
  metric: "container_cpu_usage_seconds_total",
  labels: { namespace, pod },
  value: 0.1,
});

const cases = [
  { kind: "Deployment", own: ["web-7c9d8f6b5d-x2x4z", "web-5f6b7c8d9f-q7w8r"], other: "web-stage-7c9d8f6b5d-x2x4z" },
  { kind: "StatefulSet", own: ["web-0", "web-1"], other: "web-stage-0" },
  { kind: "DaemonSet", own: ["web-x2x4z", "web-q7w8r"], other: "web-stage-x2x4z" },
  { kind: "CronJob", own: ["web-29384000-x2x4z", "web-29384010-q7w8r"], other: "web-stage-29384000-x2x4z" },
  { kind: "Pod", own: ["web"], other: "web-stage" },
];

for (const { kind, own, other } of cases) {
  test(`a ${kind} shows its own pods only`, async ({ argocd, page }) => {
    const series = [...own.map((pod) => cpu(pod)), cpu(other), cpu(own[0], "other-namespace")];
    await argocd.start(new FakePrometheus(series), config);

    await argocd.open(resource(kind, "web"));

    await expect(page.locator(".recharts-line")).toHaveCount(own.length);
    await page.locator(".recharts-surface").first().hover();
    for (const pod of own) {
      await expect(page.getByText(pod).first()).toBeVisible();
    }
    await expect(page.getByText(other)).toHaveCount(0);
  });
}
