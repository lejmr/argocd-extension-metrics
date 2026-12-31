import { test as base, Page } from "@playwright/test";
import { ChildProcess, spawn } from "child_process";
import * as fs from "fs";
import * as http from "http";
import { AddressInfo } from "net";
import * as os from "os";
import * as path from "path";
import { SERVER } from "./build-server";
import { FakePrometheus } from "./prometheus";

const UI = path.join(__dirname, "..");
const SCRIPTS: Record<string, string> = {
  "/react.js": "node_modules/react/umd/react.development.js",
  "/react-dom.js": "node_modules/react-dom/umd/react-dom.development.js",
  "/moment.js": "node_modules/moment/min/moment.min.js",
  "/extension.js": "dist/resources/extension-Metrics.js/extensions-Metrics.js",
};
// What Argo CD does: it offers its libraries, collects the extensions and renders the ones of the open resource.
const PAGE = `<!doctype html><meta charset="utf-8"><div id="root"></div>
<script src="/react.js"></script><script src="/react-dom.js"></script><script src="/moment.js"></script>
<script>
  window.Moment = window.moment;
  const extensions = [];
  window.extensionsAPI = {
    registerResourceExtension: (component, group, kind, title) => extensions.push({ component, group, kind, title }),
  };
  window.openResource = (props) => {
    const [group] = props.resource.apiVersion.includes("/") ? props.resource.apiVersion.split("/") : [""];
    const found = extensions.filter((e) => (e.group === "*" || e.group === group) && e.kind === props.resource.kind);
    const root = document.getElementById("root");
    // like in Argo CD, a new tree comes to a component that stays
    const opened = JSON.stringify(props.resource);
    if (opened !== window.opened) {
      ReactDOM.unmountComponentAtNode(root);
    }
    window.opened = opened;
    if (found.length) {
      ReactDOM.render(React.createElement(found[0].component, props), root);
    }
    return found.map((e) => e.title);
  };
</script><script src="/extension.js"></script>`;

export interface Resource {
  apiVersion: string;
  kind: string;
  metadata: { name: string; namespace: string; uid?: string };
  spec?: any;
}

export const application: Resource = {
  apiVersion: "argoproj.io/v1alpha1",
  kind: "Application",
  metadata: { name: "shop", namespace: "argocd", uid: "app" },
  spec: { project: "default" },
};

const APPS = ["Deployment", "StatefulSet", "DaemonSet", "ReplicaSet"];

export function resource(kind: string, name: string, spec: any = specOf(kind)): Resource {
  const group = APPS.includes(kind) ? "apps/" : /Job$/.test(kind) ? "batch/" : kind === "Rollout" ? "argoproj.io/" : "";
  return { apiVersion: `${group}v1`, kind, metadata: { name, namespace: "shop", uid: name }, spec };
}

function specOf(kind: string): any {
  const pod = { containers: [{ name: "main" }] };
  const template = { spec: pod };
  return { Pod: pod, CronJob: { jobTemplate: { spec: { template } } } }[kind] || { template };
}

export class ArgoCD {
  private stops: Array<() => void> = [];

  constructor(private page: Page) {}

  // start runs the real metrics server in front of a fake Prometheus, with a config.json only if there is a config
  async start(prometheus: FakePrometheus, config?: any) {
    const address = await prometheus.start();
    this.stops.push(() => prometheus.stop());
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "metrics-server-"));
    this.stops.push(() => fs.rmSync(directory, { recursive: true, force: true }));
    if (config) {
      fs.mkdirSync(path.join(directory, "app"));
      fs.writeFileSync(path.join(directory, "app/config.json"), JSON.stringify({ prometheus: config }));
    }
    const metrics = await this.runServer(directory, [`-prometheus-address=${address}`]);
    await this.page.goto(await this.serve(metrics));
  }

  // open shows a resource and returns the titles of the tabs that the extension adds to it
  open(resource: Resource, tree: any = { nodes: [] }): Promise<string[]> {
    return this.page.evaluate((props) => (window as any).openResource(props), { application, resource, tree });
  }

  stop() {
    this.stops.reverse().forEach((stop) => stop());
  }

  private async runServer(cwd: string, args: string[]): Promise<number> {
    const port = await freePort();
    const server: ChildProcess = spawn(SERVER, ["-enableTLS=false", `-port=${port}`, ...args], { cwd, stdio: "ignore" });
    this.stops.push(() => server.kill());
    for (let i = 0; i < 100; i++) {
      if (await healthy(port)) {
        return port;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error("the metrics server did not start");
  }

  private async serve(metrics: number): Promise<string> {
    const server = http.createServer((request, response) => {
      const url = request.url!;
      if (SCRIPTS[url]) {
        response.end(fs.readFileSync(path.join(UI, SCRIPTS[url])));
      } else if (url.startsWith("/extensions/metrics/")) {
        const { method, headers } = request;
        const options = { host: "127.0.0.1", port: metrics, path: url.slice("/extensions/metrics".length), method, headers };
        const forwarded = http.request(options, (answer) => {
          response.writeHead(answer.statusCode!, answer.headers);
          answer.pipe(response);
        });
        forwarded.on("error", () => response.writeHead(502).end());
        request.pipe(forwarded);
      } else if (url.startsWith("/api/")) {
        response.end('{"items": null}');
      } else {
        response.writeHead(200, { "content-type": "text/html" }).end(PAGE);
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    this.stops.push(() => {
      server.close();
      server.closeAllConnections();
    });
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = http.createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

function healthy(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    http
      .get({ host: "127.0.0.1", port, path: "/healthz" }, (answer) => {
        answer.resume();
        resolve(answer.statusCode === 200);
      })
      .on("error", () => resolve(false));
  });
}

export const test = base.extend<{ argocd: ArgoCD }>({
  argocd: async ({ page }, use) => {
    const errors: Error[] = [];
    page.on("pageerror", (error) => errors.push(error));
    const argocd = new ArgoCD(page);
    await use(argocd);
    argocd.stop();
    if (errors.length) {
      throw errors[0];
    }
  },
});

// The names and last values of the lines of a graph, as its legend shows them under the mouse.
export async function legend(page: Page, graph: string): Promise<Record<string, string>> {
  const chart = page.locator(".recharts-wrapper", { has: page.locator(".chartYLabel, text").getByText(graph, { exact: true }) }).first();
  if (!(await chart.count()) || !(await chart.locator(".recharts-line, .recharts-area").count())) {
    return {};
  }
  await chart.scrollIntoViewIfNeeded();
  const box = (await chart.locator(".recharts-cartesian-grid, .recharts-surface").first().boundingBox())!;
  await page.mouse.move(0, 0);
  await page.mouse.move(box.x + box.width / 2, box.y + 40);
  return chart.locator(".legend-content > div").evaluateAll((rows) =>
    Object.fromEntries(rows.map((row) => [row.querySelector(".legendLink")!.textContent, row.querySelector(".metrics-charts__value")!.textContent]))
  );
}

export { expect } from "@playwright/test";
