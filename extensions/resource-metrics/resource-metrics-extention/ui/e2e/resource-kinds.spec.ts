import * as fs from "fs";
import * as path from "path";
import { expect, resource, test } from "./argocd";
import { FakePrometheus } from "./prometheus";

const KINDS = ["Pod", "Deployment", "Rollout", "StatefulSet", "DaemonSet", "ReplicaSet", "CronJob", "Job"];

test("the example configuration has the Metrics tab with graphs for every kind", async ({ argocd, page }) => {
  const manifest = fs.readFileSync(path.join(__dirname, "../../../../../manifests/example-configmap.yaml"), "utf8");
  const { applications } = JSON.parse(manifest.split("config.json: |")[1]).prometheus;
  await argocd.start(new FakePrometheus(), { applications });

  for (const kind of KINDS) {
    expect(await argocd.open(resource(kind, "web")), kind).toEqual(["Metrics"]);
    await expect(page.getByText("Pods", { exact: true }), kind).toBeVisible();
  }
});
