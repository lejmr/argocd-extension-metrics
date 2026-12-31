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

test("a workload shows CPU, memory, network and disk without any configuration", async ({ argocd, page }) => {
  await argocd.start(new FakePrometheus(series));

  expect(await argocd.open(resource("Deployment", "web"))).toEqual(["Metrics"]);

  await expect.poll(() => values(page)).toEqual({
    CPU: { "all pods": "300 m" },
    "Memory (working set)": { "all pods": "180 MiB" },
    "Network received": { "all pods": "2 kB/s" },
    "Network sent": { "all pods": "6 kB/s" },
    "Disk read": { "all pods": "3 kB/s" },
    "Disk written": { "all pods": "8 kB/s" },
  });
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
    await expect(page.locator("section").first(), kind).toBeVisible();
  }
});
