import { REGISTERED } from "../src/kinds";
import { application, expect, legend, resource, test } from "./argocd";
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
    { metric: "container_fs_reads_bytes_total", labels: { ...labels, container }, value: 1500 * WINDOW },
    { metric: "container_fs_writes_bytes_total", labels: { ...labels, container }, value: 4000 * WINDOW },
    // cAdvisor also reports the sandbox and the whole pod, they must not count twice
    ...used({ ...labels, container: "POD" }, 0.1),
    ...used(labels, 1.1),
    { metric: "container_network_receive_bytes_total", labels, value: 1000 * WINDOW },
    { metric: "container_network_transmit_bytes_total", labels, value: 3000 * WINDOW },
  ];
};
// the queries divide the increase over a window by its length, 120 seconds for the last hour
const WINDOW = 120;
const series = [...pod("web-7c9d8f6b5d-x2x4z", "web", 0.1, 100), ...pod("web-7c9d8f6b5d-b9k4m", "web", 0.2, 80)];
const tree = {
  nodes: [
    { group: "apps", kind: "Deployment", namespace: "shop", name: "web" },
    { group: "apps", kind: "StatefulSet", namespace: "shop", name: "db" },
  ],
};

test("a workload shows CPU, memory, network and disk without any configuration", async ({ argocd, page }) => {
  await argocd.start(new FakePrometheus(series));

  expect(await argocd.open(resource("Deployment", "web"))).toEqual(["Metrics"]);

  const x = "web-7c9d8f6b5d-x2x4z", b = "web-7c9d8f6b5d-b9k4m";
  await expect.poll(() => legend(page, "CPU")).toEqual({ [x]: "0.1 cores", [b]: "0.2 cores" });
  await expect.poll(() => legend(page, "Memory")).toEqual({ [x]: "100 MiB", [b]: "80 MiB" });
  await expect.poll(() => legend(page, "Network received")).toEqual({ [x]: "1 kB/s", [b]: "1 kB/s" });
  await expect.poll(() => legend(page, "Disk written")).toEqual({ [x]: "4 kB/s", [b]: "4 kB/s" });
  for (const interval of ["1h", "6h", "24h", "7d"]) {
    await expect(page.getByText(interval, { exact: true })).toBeVisible();
  }
});

test("the server has a dashboard for every kind that the UI registers", async ({ argocd, page }) => {
  await argocd.start(new FakePrometheus());

  for (const { group, kind } of REGISTERED) {
    const opened = kind === "Application" ? application : { ...resource(kind, "web"), apiVersion: group ? `${group}/v1` : "v1" };
    expect(await argocd.open(opened, tree), kind).toEqual(["Metrics"]);
    await expect(page.getByText("7d", { exact: true }), kind).toBeVisible();
    await expect(page.locator(".application-metrics__RowTitle").first(), kind).toBeVisible();
  }
});

test("a long interval has fewer points and no gaps in the lines", async ({ argocd, page }) => {
  const prometheus = new FakePrometheus(series);
  await argocd.start(prometheus);

  await argocd.open(resource("Deployment", "web"));
  await page.getByText("7d", { exact: true }).click();

  await expect.poll(() => legend(page, "CPU")).toEqual({
    "web-7c9d8f6b5d-x2x4z": expect.stringContaining("cores"),
    "web-7c9d8f6b5d-b9k4m": expect.stringContaining("cores"),
  });
  const line = page.locator(".recharts-line-curve, .recharts-area-curve").first();
  expect((await line.getAttribute("d"))!.match(/M/g)).toHaveLength(1);
});

test("an application with many workloads is sent in the body", async ({ argocd, page }) => {
  const names = Array.from({ length: 200 }, (_, i) => `a-service-with-quite-a-long-name-${i}`);
  // Argo CD leaves out the group of the core kinds; what is not a workload must not be asked for
  const nodes = [
    ...names.map((name) => ({ group: "apps", kind: "StatefulSet", namespace: "shop", name })),
    ...["Service", "ConfigMap"].map((kind) => ({ kind, namespace: "shop", name: "data" })),
  ];
  const methods: string[] = [];
  page.on("request", (request) => request.url().includes("/graphs/") && methods.push(request.method()));
  await argocd.start(new FakePrometheus([0, 199].flatMap((i) => pod(`${names[i]}-0`, "main", 0.1, 1))));

  await argocd.open(application, { nodes });

  await expect.poll(async () => Object.keys(await legend(page, "CPU"))).toEqual([`${names[0]}-0`, `${names[199]}-0`]);
  expect(new Set(methods)).toEqual(new Set(["POST"]));
});
