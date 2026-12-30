import { Page } from "@playwright/test";
import { application, expect, resource, test } from "./argocd";
import { FakePrometheus } from "./prometheus";

const pods = '{namespace=~"{{.namespaces}}",pod=~"{{.pods}}"}';
const usage = (name: string, title: string, yAxisUnit: string, expression: string) => ({
  name,
  title,
  yAxisUnit,
  graphType: "usage",
  metricName: "pod",
  resource: name,
  queryExpression: `sum by (pod) (${expression})`,
  totalQueryExpression: `sum(${expression})`,
});
const dashboard = {
  rows: [
    {
      name: "usage",
      graphs: [
        usage("cpu", "CPU", "cores", `rate(container_cpu_usage_seconds_total${pods}[{{.window}}])`),
        usage("memory", "Memory", "bytes", `container_memory_working_set_bytes${pods}`),
      ],
    },
  ],
};
const config = { applications: [{ name: "default", default: true, defaultDashboard: dashboard }] };

const pod = (name: string, cpu: number, memory: number, until?: number) => [
  { metric: "container_cpu_usage_seconds_total", labels: { namespace: "shop", pod: name }, value: cpu, until },
  { metric: "container_memory_working_set_bytes", labels: { namespace: "shop", pod: name }, value: memory * 2 ** 20, until },
];
const series = [
  ...pod("web-7c9d8f6b5d-x2x4z", 0.1, 100),
  ...pod("web-7c9d8f6b5d-b9k4m", 0.05, 80),
  ...pod("web-5f6b7c8d9f-q7w8r", 0.2, 60, 0.5),
  ...pod("db-0", 0.3, 300),
];
const web = resource("Deployment", "web", {
  replicas: 2,
  template: {
    spec: {
      containers: [{ name: "web", resources: { requests: { cpu: "100m", memory: "128Mi" }, limits: { memory: "256Mi" } } }],
    },
  },
});
const tree = {
  nodes: [
    { group: "apps", kind: "Deployment", namespace: "shop", name: "web" },
    { group: "apps", kind: "StatefulSet", namespace: "shop", name: "db" },
  ],
};

// the table under a graph, row by row
const table = (page: Page, title: string) =>
  page
    .locator("section", { has: page.getByText(title, { exact: true }) })
    .locator("tr")
    .evaluateAll((rows) => rows.map((row) => [...row.children].map((cell) => cell.textContent)));

test("a workload shows the sum of its pods with their requests and limits", async ({ argocd, page }) => {
  // without the pod that is gone, so that the line is flat
  await argocd.start(new FakePrometheus(series.filter(({ until }) => !until)), config);

  await argocd.open(web);

  await expect.poll(() => table(page, "CPU")).toEqual([
    ["", "Now", "Average", "Max", "Request"],
    ["all pods", "150 m", "150 m", "150 m", "200 m"],
  ]);
  expect(await table(page, "Memory")).toEqual([
    ["", "Now", "Average", "Max", "Request", "Limit"],
    ["all pods", "180 MiB", "180 MiB", "180 MiB", "256 MiB", "512 MiB"],
  ]);
  await expect(page.getByText("Limit 512 MiB")).toBeVisible();
});

test("a workload shows every pod, also one that is gone", async ({ argocd, page }) => {
  await argocd.start(new FakePrometheus(series), config);

  await argocd.open(web);
  await page.getByRole("button", { name: "By pod" }).click();

  await expect.poll(() => table(page, "CPU")).toEqual([
    ["pod", "Now", "Average", "Max", "Request"],
    ["web-5f6b7c8d9f-q7w8r", "–", "200 m", "200 m", "100 m"],
    ["web-7c9d8f6b5d-b9k4m", "50 m", "50 m", "50 m", "100 m"],
    ["web-7c9d8f6b5d-x2x4z", "100 m", "100 m", "100 m", "100 m"],
  ]);
});

test("the application shows the pods of all its workloads", async ({ argocd, page }) => {
  await argocd.start(new FakePrometheus([...series, ...pod("stranger-0", 5, 5000)]), config);

  await argocd.open(application, tree);
  await page.getByRole("button", { name: "By pod" }).click();

  await expect
    .poll(async () => (await table(page, "CPU")).map(([name]) => name))
    .toEqual(["pod", "db-0", "web-5f6b7c8d9f-q7w8r", "web-7c9d8f6b5d-b9k4m", "web-7c9d8f6b5d-x2x4z"]);
});

test("a failed query is reported", async ({ argocd, page }) => {
  const prometheus = new FakePrometheus(series);
  prometheus.fail = () => "too many samples";
  await argocd.start(prometheus, config);

  await argocd.open(web);

  await expect(page.getByRole("alert")).toContainText("Metrics could not be loaded");
});
