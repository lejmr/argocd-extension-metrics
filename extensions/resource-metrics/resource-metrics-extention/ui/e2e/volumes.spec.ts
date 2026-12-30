import { application, expect, resource, test } from "./argocd";
import { FakePrometheus } from "./prometheus";

test("the volumes of a workload and of the application are shown", async ({ argocd, page }) => {
  const volume = (name: string, value: number) => ({
    metric: "kubelet_volume_stats_used_bytes",
    labels: { namespace: "shop", persistentvolumeclaim: name },
    value,
  });
  const prometheus = new FakePrometheus([volume("data-db-0", 60), volume("backup", 20), volume("data-db-stage-0", 90)]);
  prometheus.reply(/kubelet_volume_stats/, (found) =>
    found.map(({ labels, value }) => ({ labels: { volume: labels.persistentvolumeclaim }, value }))
  );
  await argocd.start(prometheus);
  const usage = page.locator("section", { has: page.getByText("Volume usage", { exact: true }) }).locator("tbody tr");

  await argocd.open(resource("StatefulSet", "db", {
    template: { spec: { containers: [{ name: "db" }], volumes: [{ name: "b", persistentVolumeClaim: { claimName: "backup" } }] } },
    volumeClaimTemplates: [{ metadata: { name: "data" } }],
  }));
  await expect(usage).toHaveText([/^backup\s*20 %/, /^data-db-0\s*60 %/]);

  await argocd.open(resource("PersistentVolumeClaim", "backup"));
  await expect(usage).toHaveText([/^backup\s*20 %/]);

  // as Argo CD sends it: the core kinds have no group, and an object names its owner
  const owner = { group: "apps", kind: "StatefulSet", namespace: "shop", name: "db" };
  const claim = { kind: "PersistentVolumeClaim", namespace: "shop", name: "data-db-0", parentRefs: [owner] };
  await argocd.open(application, { nodes: [owner, claim] });
  await expect(usage).toHaveText([/^data-db-0\s*60 %/]);

  await argocd.open(resource("Deployment", "web"));
  await expect(page.getByText("Disk written", { exact: true })).toBeVisible();
  await expect(page.getByText("Volume usage", { exact: true })).toHaveCount(0);
});
