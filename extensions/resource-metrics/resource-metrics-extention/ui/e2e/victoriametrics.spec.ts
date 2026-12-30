import { expect, resource, test } from "./argocd";
import { FakePrometheus } from "./prometheus";

const labels = { namespace: "shop", pod: "sync-29384000-x2x4z", container: "sync" };
const series = [
  // the increase over a window of 120 seconds
  { metric: "container_cpu_usage_seconds_total", labels, value: 6 },
  { metric: "container_memory_working_set_bytes", labels, value: 50 * 2 ** 20 },
];
const cronJob = resource("CronJob", "sync");
const cpuQueries = (prometheus: FakePrometheus) => prometheus.queries.filter((query) => query.includes("container_cpu"));

test("a CronJob on VictoriaMetrics uses increase_pure() when it is allowed", async ({ argocd, page }) => {
  const prometheus = new FakePrometheus(series);
  // what a small VictoriaMetrics says to the query for Prometheus when there are thousands of runs
  prometheus.fail = (query) => (query.includes(" offset ") ? "not enough memory" : undefined);
  await argocd.start(prometheus, { provider: { victoriaMetrics: true } });

  await argocd.open(cronJob);

  await expect(page.locator("tbody tr").first()).toHaveText(/^all pods\s*50 m/);
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(cpuQueries(prometheus).every((query) => query.includes("increase_pure("))).toBe(true);
});

test("a CronJob uses plain PromQL without the setting", async ({ argocd, page }) => {
  const prometheus = new FakePrometheus(series);
  prometheus.unknownFunctions = ["increase_pure"];
  await argocd.start(prometheus);

  await argocd.open(cronJob);

  await expect(page.locator("tbody tr").first()).toHaveText(/^all pods\s*50 m/);
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(cpuQueries(prometheus).some((query) => query.includes("increase_pure("))).toBe(false);
});
