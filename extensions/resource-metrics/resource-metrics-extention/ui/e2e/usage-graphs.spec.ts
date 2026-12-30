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
const dashboards = [{ groupKind: "application", ...dashboard }];
const config = { applications: [{ name: "default", default: true, defaultDashboard: dashboard, dashboards }] };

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

test("a failed query is reported with its reason", async ({ argocd, page }) => {
  const prometheus = new FakePrometheus(series);
  prometheus.fail = () => "too many samples";
  await argocd.start(prometheus, config);

  await argocd.open(web);

  await expect(page.getByRole("alert")).toContainText("too many samples");
});

test("one failed query does not hide the other graphs", async ({ argocd, page }) => {
  const prometheus = new FakePrometheus(series);
  prometheus.fail = (query) => (query.includes("cpu") ? "too many samples" : undefined);
  await argocd.start(prometheus, config);

  await argocd.open(web);

  await expect(page.getByRole("alert")).toContainText("too many samples");
  await expect.poll(async () => (await table(page, "Memory")).length).toBe(2);
});

test("the memory of a job is not multiplied, its processor is", async ({ argocd, page }) => {
  const job = resource("Job", "load", { parallelism: 2, template: web.spec.template });
  await argocd.start(new FakePrometheus([...pod("load-x2x4z", 0.1, 100)]), config);

  await argocd.open(job);

  await expect.poll(async () => (await table(page, "Memory"))[1]).toEqual(["largest pod", "100 MiB", "100 MiB", "100 MiB", "128 MiB", "256 MiB"]);
  expect((await table(page, "CPU"))[1]).toEqual(["all pods", "100 m", "100 m", "100 m", "200 m"]);
});

test("an application with many workloads is sent in the body", async ({ argocd, page }) => {
  const names = Array.from({ length: 200 }, (_, i) => `a-service-with-quite-a-long-name-${i}`);
  const nodes = names.map((name) => ({ group: "apps", kind: "StatefulSet", namespace: "shop", name }));
  const methods: string[] = [];
  page.on("request", (request) => request.url().includes("/graphs/") && methods.push(request.method()));
  await argocd.start(new FakePrometheus(names.flatMap((name) => pod(`${name}-0`, 0.01, 1))), config);

  await argocd.open(application, { nodes });

  await expect.poll(async () => (await table(page, "CPU"))[1]).toEqual(["all pods", "2 cores", "2 cores", "2 cores"]);
  expect(new Set(methods)).toEqual(new Set(["POST"]));
});

test("a row can mix usage graphs with others, and the interval can be changed", async ({ argocd, page }) => {
  const line = { ...dashboard.rows[0].graphs[0], name: "line", title: "Line", graphType: "line" };
  const mixed = { intervals: ["1h", "6h"], rows: [{ name: "usage", graphs: [line, { ...dashboard.rows[0].graphs[0], totalQueryExpression: "" }] }] };
  await argocd.start(new FakePrometheus(series), { applications: [{ default: true, defaultDashboard: mixed }] });

  await argocd.open(web);
  await expect(page.locator(".recharts-line")).toHaveCount(3);
  await expect(page.locator("section")).toHaveCount(1);

  const reloaded = page.waitForRequest((request) => request.url().includes("duration=21600s"));
  await page.getByText("6h", { exact: true }).click();
  await reloaded;
});

test("a default dashboard is not used for an application", async ({ argocd, page }) => {
  const titled = { ...dashboard, rows: [{ name: "usage", graphs: [{ ...dashboard.rows[0].graphs[0], title: "Of one workload" }] }] };
  await argocd.start(new FakePrometheus(series), { applications: [{ default: true, defaultDashboard: titled }] });

  await argocd.open(web);
  await expect(page.getByText("Of one workload")).toBeVisible();
  await argocd.open(application, tree);
  await expect(page.locator("section").first()).toBeVisible();
  await expect(page.getByText("Of one workload")).toHaveCount(0);
});
