import { application, expect, resource, test } from "./argocd";
import { FakePrometheus, Series } from "./prometheus";

const route = (service: string) => ({ backend: { service: { name: service, port: { number: 80 } } } });
const ingress = { ...resource("Ingress", "shop", { rules: [{ http: { paths: [route("web")] } }] }), apiVersion: "networking.k8s.io/v1" };
const workload = { group: "apps", kind: "Deployment", namespace: "shop", name: "web" };
const ingressNodes = [
  { group: "networking.k8s.io", kind: "Ingress", namespace: "shop", name: "shop" },
  { group: "", kind: "Service", namespace: "shop", name: "web" },
];

const metrics = ["requests_total", "request_duration_seconds_bucket", "responses_bytes_total"];
const traefik = (service: string, code: string, value: number): Series[] =>
  metrics.map((metric) => ({ metric: `traefik_service_${metric}`, labels: { service, code }, value }));
const nginx = (name: string, status: string, value: number): Series[] => [
  { metric: "nginx_ingress_controller_requests", labels: { namespace: "shop", ingress: name, status }, value },
];

// The queries do more than add up, so work out what Prometheus would answer from the series that they select.
function prometheus(series: Series[]) {
  const fake = new FakePrometheus(series);
  const code = ({ labels }: Series) => labels.code || labels.status;
  const sum = (found: Series[], first = "") =>
    found.filter((s) => code(s).startsWith(first)).reduce((total, { value }) => total + value, 0);
  fake.reply(/histogram_quantile/, (found) =>
    found.length ? [{ labels: { quantile: "p50" }, value: 0.05 }, { labels: { quantile: "p95" }, value: 0.4 }] : []
  );
  fake.reply(/100 \*/, (found) =>
    found.length ? ["4", "5"].map((c) => ({ labels: { status: `${c}xx` }, value: (100 * sum(found, c)) / sum(found) })) : []
  );
  fake.reply(/by \(status\)/, (found) =>
    ["2", "3", "4", "5"].filter((c) => sum(found, c)).map((c) => ({ labels: { status: `${c}xx` }, value: sum(found, c) }))
  );
  return fake;
}

const web = [...traefik("shop-web-80@kubernetes", "200", 9), ...traefik("shop-web-80@kubernetes", "502", 1)];
const stage = traefik("shop-web-stage-80@kubernetes", "500", 50);

test("an Ingress shows its requests, errors, response time and data sent", async ({ argocd, page }) => {
  await argocd.start(prometheus([...web, ...stage]));

  expect(await argocd.open(ingress)).toEqual(["Metrics"]);

  await expect(page.locator("section header strong")).toHaveText(["Requests", "Errors", "Response time", "Data sent"]);
  const rows = (title: string) => page.locator("section", { has: page.getByText(title, { exact: true }) }).locator("tbody tr");
  await expect(rows("Requests")).toHaveText([/^2xx\s*9 req\/s/, /^5xx\s*1 req\/s/]);
  await expect(rows("Errors")).toHaveText([/^4xx\s*0 %/, /^5xx\s*10 %/]);
  await expect(rows("Response time")).toHaveText([/^p50\s*50 ms/, /^p95\s*400 ms/]);
});

test("an Ingress of ingress-nginx is found by its name", async ({ argocd, page }) => {
  await argocd.start(prometheus([...nginx("shop", "200", 7), ...nginx("shop-stage", "200", 50)]));

  await argocd.open(ingress);

  await expect(page.locator("tbody tr").first()).toHaveText(/^2xx\s*7 req\/s/);
});

test("an application with an ingress has the Ingress tab", async ({ argocd, page }) => {
  await argocd.start(prometheus(web));

  await argocd.open(application, { nodes: [workload, ...ingressNodes] });

  await expect(page.locator(".application-metrics__Tab")).toHaveText(["Resources", "Ingress"]);
  await page.getByText("Ingress", { exact: true }).click();
  await expect(page.locator("tbody tr").first()).toHaveText(/^2xx\s*9 req\/s/);
});

test("an application without an ingress has no Ingress tab", async ({ argocd, page }) => {
  await argocd.start(prometheus(web));

  await argocd.open(application, { nodes: [workload] });

  await expect(page.getByText("CPU", { exact: true })).toBeVisible();
  await expect(page.getByText("Ingress")).toHaveCount(0);
});

for (const kind of ["Pod", "Deployment"]) {
  test(`a ${kind} shows nothing about ingresses`, async ({ argocd, page }) => {
    await argocd.start(prometheus(web));

    await argocd.open(resource(kind, "web"), { nodes: [workload, ...ingressNodes] });

    await expect(page.getByText("CPU", { exact: true })).toBeVisible();
    await expect(page.getByText("Ingress")).toHaveCount(0);
    await expect(page.getByText("Requests")).toHaveCount(0);
  });
}

test("the Ingress tab appears when the tree is loaded later", async ({ argocd, page }) => {
  await argocd.start(prometheus(web));

  await argocd.open(application, { nodes: [] });
  await expect(page.getByText("No pods to measure here")).toBeVisible();
  await expect(page.getByText("Ingress", { exact: true })).toHaveCount(0);

  await argocd.open(application, { nodes: [workload, ...ingressNodes] });
  await expect(page.locator(".application-metrics__Tab")).toHaveText(["Resources", "Ingress"]);
});

test("a route to more services shows them, and nothing of the Ingress to the same one", async ({ argocd, page }) => {
  const services = [{ name: "web", port: 80 }, { name: "api", namespace: "other", port: 8080 }];
  const route = { ...resource("IngressRoute", "shop", { routes: [{ services }] }), apiVersion: "traefik.io/v1alpha1" };
  await argocd.start(prometheus([...web, ...traefik("shop-web-80@kubernetescrd", "200", 2), ...traefik("other-api-8080@kubernetescrd", "200", 3)]));

  await argocd.open(route);

  await expect(page.locator("tbody tr").first()).toHaveText(/^2xx\s*5 req\/s/);
});

test("rows of an own tab are not mixed up with the ingresses", async ({ argocd, page }) => {
  const graph = { title: "Own", metricName: "status", queryExpression: "sum by (status) (up)" };
  await argocd.start(prometheus(web), { tabs: [{ name: "HTTP", rows: [{ graphs: [graph] }, { scope: "ingress", graphs: [{ ...graph, title: "Of ingresses" }] }] }] });

  // an Ingress that is named like the application has no pods
  await argocd.open({ ...ingress, metadata: { ...ingress.metadata, name: application.metadata.name } }, { nodes: [workload] });
  await page.getByText("HTTP", { exact: true }).click();
  await expect(page.getByText("No pods to measure here")).toBeVisible();
  await expect(page.getByText("Of ingresses")).toBeVisible();

  await argocd.open(resource("Deployment", "web"));
  await page.getByText("HTTP", { exact: true }).click();
  await expect(page.getByText("Own", { exact: true })).toBeVisible();
  await expect(page.getByText("Of ingresses")).toHaveCount(0);
});
