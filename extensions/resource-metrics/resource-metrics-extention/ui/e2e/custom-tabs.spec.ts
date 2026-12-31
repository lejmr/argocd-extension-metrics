import { expect, legend, resource, test } from "./argocd";
import { FakePrometheus } from "./prometheus";

const requests = {
  title: "Requests",
  metricName: "status",
  yAxisUnit: "req/s",
  queryExpression:
    'sum by (status) (rate(http_server_requests_seconds_count{namespace=~"{{.namespaces}}",pod=~"{{.pods}}"}[{{.window}}]))',
};
const config = { tabs: [{ name: "HTTP server", kinds: ["deployment"], rows: [{ graphs: [requests] }] }] };
const count = (pod: string, status: string, value: number) => ({
  metric: "http_server_requests_seconds_count",
  labels: { namespace: "shop", pod, status },
  value,
});
const series = [
  count("web-7c9d8f6b5d-x2x4z", "200", 8),
  count("web-7c9d8f6b5d-b9k4m", "200", 4),
  count("web-7c9d8f6b5d-b9k4m", "500", 0.5),
  count("web-stage-7c9d8f6b5d-x2x4z", "200", 100),
];

test("an own tab is next to the built-in one, only on its kinds", async ({ argocd, page }) => {
  await argocd.start(new FakePrometheus(series), config);

  await argocd.open(resource("Deployment", "web"));
  await expect(page.locator(".application-metrics__Tab")).toHaveText(["Resources", "HTTP server"]);
  await page.getByText("HTTP server").click();
  await expect.poll(() => legend(page, "Requests")).toEqual({ 200: "12 req/s", 500: "0.5 req/s" });
  await expect(page.locator(".application-metrics__RowTitle").getByText("CPU", { exact: true })).toHaveCount(0);

  await argocd.open(resource("StatefulSet", "db"));
  await expect(page.locator(".application-metrics__RowTitle").getByText("CPU", { exact: true })).toBeVisible();
  await expect(page.getByText("HTTP server")).toHaveCount(0);
});
