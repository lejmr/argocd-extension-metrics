import { Page } from "@playwright/test";
import { REGISTERED } from "../src/kinds";
import { application, expect, resource, test } from "./argocd";
import { FakePrometheus } from "./prometheus";

const MiB = 2 ** 20;
const pod = (name: string, container: string, cpu: number, memory: number) => {
  const labels = { namespace: "shop", pod: name };
  const used = (labels: Record<string, string>, share: number) => [
    { metric: "container_cpu_usage_seconds_total", labels, value: cpu * share * WINDOW },
    { metric: "container_memory_working_set_bytes", labels, value: memory * share * MiB },
  ];
  return [
    ...used({ ...labels, container }, 1),
    // cAdvisor also reports the sandbox and the whole pod, they must not count twice
    ...used({ ...labels, container: "POD" }, 0.1),
    ...used(labels, 1.1),
    { metric: "container_network_receive_bytes_total", labels, value: 1000 * WINDOW },
    { metric: "container_network_transmit_bytes_total", labels, value: 3000 * WINDOW },
  ];
};
// the queries divide the increase over a window by its length, 120 seconds for the last hour
const WINDOW = 120;
const series = [...pod("web-7c9d8f6b5d-x2x4z", "web", 0.1, 100), ...pod("web-7c9d8f6b5d-b9k4m", "web", 0.2, 80), ...pod("db-0", "postgres", 0.3, 300)];
const tree = {
  nodes: [
    { group: "apps", kind: "Deployment", namespace: "shop", name: "web" },
    { group: "apps", kind: "StatefulSet", namespace: "shop", name: "db" },
  ],
};

// title of a graph -> name of a line -> its value now
const values = (page: Page) =>
  page.locator("section").evaluateAll((graphs) =>
    Object.fromEntries(
      graphs.map((graph) => [
        graph.querySelector("strong")!.textContent,
        Object.fromEntries([...graph.querySelectorAll("tbody tr")].map((row) => [row.children[0].textContent, row.children[1].textContent])),
      ])
    )
  );

test("a workload shows CPU, memory and network without any configuration", async ({ argocd, page }) => {
  await argocd.start(new FakePrometheus(series));

  expect(await argocd.open(resource("Deployment", "web"))).toEqual(["Metrics"]);

  await expect.poll(() => values(page)).toEqual({
    CPU: { "all pods": "300 m" },
    "Memory (working set)": { "all pods": "180 MiB" },
    "Network received": { "all pods": "2 kB/s" },
    "Network sent": { "all pods": "6 kB/s" },
  });
  for (const interval of ["1h", "6h", "24h", "7d"]) {
    await expect(page.getByText(interval, { exact: true })).toBeVisible();
  }
});

test("a pod shows its containers", async ({ argocd, page }) => {
  await argocd.start(new FakePrometheus(series));

  await argocd.open(resource("Pod", "db-0", { containers: [{ name: "postgres" }] }));

  await expect.poll(() => values(page)).toEqual({
    CPU: { postgres: "300 m" },
    "Memory (working set)": { postgres: "300 MiB" },
    "Network received": { "db-0": "1 kB/s" },
    "Network sent": { "db-0": "3 kB/s" },
  });
});

test("the application shows all its workloads", async ({ argocd, page }) => {
  await argocd.start(new FakePrometheus(series));

  await argocd.open(application, tree);

  await expect.poll(async () => (await values(page)).CPU).toEqual({ "all pods": "600 m" });
});

test("a dashboard from the configuration replaces the built-in one of its kind", async ({ argocd, page }) => {
  const graph = {
    name: "restarts",
    title: "Restarts",
    graphType: "usage",
    metricName: "pod",
    yAxisUnit: "cores",
    queryExpression: 'sum by (pod) (container_restarts{pod=~"{{.pods}}"})',
  };
  const dashboards = [{ groupKind: "deployment", rows: [{ name: "own", graphs: [graph] }] }];
  await argocd.start(new FakePrometheus(series), { applications: [{ name: "default", default: true, dashboards }] });

  await argocd.open(resource("Deployment", "web"));
  await expect(page.getByText("Restarts")).toBeVisible();
  await expect(page.getByText("Memory (working set)")).toHaveCount(0);

  await argocd.open(resource("StatefulSet", "db"));
  await expect(page.getByText("Memory (working set)")).toBeVisible();
});

test("the server has a dashboard for every kind that the UI registers", async ({ argocd, page }) => {
  await argocd.start(new FakePrometheus());

  for (const { group, kind } of REGISTERED) {
    const opened = kind === "Application" ? application : { ...resource(kind, "web"), apiVersion: group ? `${group}/v1` : "v1" };
    expect(await argocd.open(opened, tree), kind).toEqual(["Metrics"]);
    await expect(page.getByText("7d", { exact: true }), kind).toBeVisible();
    await expect(page.locator("section").first(), kind).toBeVisible();
  }
});

test("the interval of a pod can be changed", async ({ argocd, page }) => {
  await argocd.start(new FakePrometheus(series));

  await argocd.open(resource("Pod", "db-0"));
  const reloaded = page.waitForRequest((request) => request.url().includes("duration=604800s"));
  await page.getByText("7d", { exact: true }).click();
  await reloaded;
});
