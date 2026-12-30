// Which pods belong to the open resource, and what they request.

export type References = Record<string, Record<string, number | undefined>>;

export interface Scope {
  // "Kind/namespace/name" items; the server turns them into a pattern of pod names
  workloads: string[];
  // a pod is shown by its containers, anything else by its pods
  perContainer: boolean;
  // runs that come one after another instead of running all the time
  batch: boolean;
  // {cpu: {Request: {...}, Limit: {...}}, memory: {...}}, the inner keys are names of series
  resources: Record<string, References>;
  // how many pods the workload runs now, to add up their requests and limits
  count: number;
}

const KINDS: Record<string, string[]> = {
  apps: ["Deployment", "ReplicaSet", "StatefulSet", "DaemonSet"],
  batch: ["CronJob", "Job"],
  "argoproj.io": ["Rollout"],
};
const WORKLOADS = Object.values(KINDS).flat();

function podCount({ kind, spec, status }: any): number {
  if (kind === "DaemonSet") {
    return status?.desiredNumberScheduled || 0;
  }
  if (kind === "Job" || kind === "CronJob") {
    return (kind === "Job" ? spec : spec.jobTemplate.spec).parallelism ?? 1;
  }
  return spec.replicas ?? 1;
}

// Null means that there is nothing to show.
export function scopeOf(resource: any, application: any, tree: any): Scope | null {
  const { kind } = resource;
  const { name, namespace } = resource.metadata;
  const workloads = [`${kind}/${namespace}/${name}`];
  if (kind === "Pod") {
    return {
      workloads,
      perContainer: true,
      batch: (resource.metadata.ownerReferences || []).some((owner: any) => owner.kind === "Job"),
      resources: resourcesOf(resource.spec, true),
      count: 1,
    };
  }
  if (WORKLOADS.includes(kind)) {
    const { template } = kind === "CronJob" ? resource.spec.jobTemplate.spec : resource.spec;
    return {
      workloads,
      perContainer: false,
      batch: kind === "Job" || kind === "CronJob",
      // a Rollout may take its template from a Deployment
      resources: template?.spec ? resourcesOf(template.spec, false) : {},
      count: podCount(resource),
    };
  }
  // The application: its workloads, and the pods that no known workload owns.
  // In an app of apps the tab also opens on a child, whose pods are not in this tree.
  if (name !== application.metadata.name) {
    return null;
  }
  const known = (node: any) => (KINDS[node.group] || []).includes(node.kind);
  const nodes = (tree?.nodes || []).filter(
    (node: any) => (known(node) || (node.kind === "Pod" && !node.group)) && !(node.parentRefs || []).some(known)
  );
  if (nodes.length === 0) {
    return null;
  }
  return {
    workloads: nodes.map((node: any) => `${node.kind}/${node.namespace}/${node.name}`).sort(),
    perContainer: false,
    batch: false,
    resources: {},
    count: 0,
  };
}

const UNITS: Record<string, number> = {
  m: 1e-3, k: 1e3, M: 1e6, G: 1e9, T: 1e12, Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3, Ti: 1024 ** 4,
};

export function parseQuantity(quantity: string | number): number {
  const [, value, unit] = /^([0-9.]+(?:[eE][0-9]+)?)(.*)$/.exec(String(quantity)) || [];
  return Number(value) * (unit ? UNITS[unit] : 1);
}

function resourcesOf(spec: any, perContainer: boolean): Record<string, References> {
  // init containers that keep running are sidecars
  const containers = spec.containers.concat((spec.initContainers || []).filter((c: any) => c.restartPolicy === "Always"));
  const read = (resource: string, field: string): Record<string, number | undefined> => {
    const values: Array<number | undefined> = containers
      .map((c: any) => c.resources?.[field]?.[resource])
      .map((quantity: any) => (quantity === undefined ? undefined : parseQuantity(quantity)));
    if (perContainer) {
      return Object.fromEntries(containers.map((c: any, i: number) => [c.name, values[i]]));
    }
    // one container without a limit leaves the whole pod without one
    const known = values.filter((v) => v !== undefined);
    const incomplete = known.length === 0 || (field === "limits" && known.length < values.length);
    return { "": incomplete ? undefined : known.reduce((a, b) => a + b, 0) };
  };
  return Object.fromEntries(
    ["cpu", "memory"].map((resource) => [
      resource,
      { Request: read(resource, "requests"), Limit: read(resource, "limits") },
    ])
  );
}

// The same for all pods of the workload together.
export function timesPods(references: References, count: number): References {
  return Object.fromEntries(
    Object.entries(references).map(([label, { "": value }]) => [
      label,
      { "": value === undefined || !count ? undefined : value * count },
    ])
  );
}
