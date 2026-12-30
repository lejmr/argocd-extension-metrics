// Which pods, ingresses or volumes belong to the open resource, and what the pods request.

import { INGRESSES, WORKLOADS } from "../../kinds";

export type References = Record<string, Record<string, number | undefined>>;

export interface Scope {
  // Parameters for the server, which turns them into patterns of pod names or labels of an ingress controller:
  // workloads and ingresses are "Kind/namespace/name" items, services are "namespace/name/port", claims are "namespace/name"
  query: Record<string, string>;
  // a pod is shown by its containers, anything else by its pods
  perContainer: boolean;
  // runs that come one after another instead of running all the time
  batch: boolean;
  // {cpu: {Request: {...}, Limit: {...}}, memory: {...}}, the inner keys are names of series
  resources: Record<string, References>;
  // how many pods the workload runs now, to add up their requests and limits
  count: number;
}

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
export function scopeOf(row: any, resource: any, application: any, tree: any): Scope | null {
  switch (row.scope) {
    case "ingress":
      return ingressScope(resource, application, tree);
    case "volumes":
      return volumeScope(resource, application, tree);
    default:
      return podScope(resource, application, tree);
  }
}

function volumeScope(resource: any, application: any, tree: any): Scope | null {
  const { kind, spec } = resource;
  const { name, namespace } = resource.metadata;
  let claims: string[] = [];
  if (kind === "PersistentVolumeClaim") {
    claims = [`${namespace}/${name}`];
  } else if (kind === "Pod" || WORKLOADS[kind]) {
    const { template, volumeClaimTemplates } = kind === "CronJob" ? spec.jobTemplate.spec : spec;
    claims = ((kind === "Pod" ? spec : template?.spec)?.volumes || [])
      .filter((volume: any) => volume.persistentVolumeClaim)
      .map((volume: any) => `${namespace}/${volume.persistentVolumeClaim.claimName}`)
      // a StatefulSet makes a claim for every pod, the server puts the number of the pod in place of the star
      .concat((volumeClaimTemplates || []).map((claim: any) => `${namespace}/${claim.metadata.name}-${name}-*`));
  } else if (kind === "Application" && name === application.metadata.name) {
    claims = (tree?.nodes || [])
      .filter((node: any) => node.kind === "PersistentVolumeClaim" && !node.group)
      .map((node: any) => `${node.namespace}/${node.name}`);
  }
  if (claims.length === 0) {
    return null;
  }
  return { query: { claims: claims.sort().join(",") }, perContainer: false, batch: false, resources: {}, count: 0 };
}

function ingressScope(resource: any, application: any, tree: any): Scope | null {
  const { kind, spec } = resource;
  const { name, namespace } = resource.metadata;
  let ingresses = [`${kind}/${namespace}/${name}`];
  let services: string[] = [];
  if (kind === "Ingress") {
    services = (spec.rules || [])
      .flatMap((rule: any) => rule.http?.paths || [])
      .filter((path: any) => path.backend?.service)
      .map(({ backend: { service } }: any) => `${namespace}/${service.name}/${service.port?.number || service.port?.name || ""}`);
  } else if (kind === "IngressRoute") {
    // Traefik counts the only service of a route under the name of the route, and more of them under their own names
    services = (spec.routes || [])
      .filter((route: any) => route.services?.length > 1)
      .flatMap((route: any) => route.services)
      .filter((service: any) => (service.kind || "Service") === "Service")
      .map((service: any) => `${service.namespace || namespace}/${service.name}/${service.port || ""}`);
  } else if (kind === "Application" && name === application.metadata.name) {
    const nodes = tree?.nodes || [];
    ingresses = nodes
      .filter((node: any) => INGRESSES[node.kind]?.includes(node.group))
      .map((node: any) => `${node.kind}/${node.namespace}/${node.name}`);
    services = nodes
      .filter((node: any) => node.kind === "Service" && !node.group)
      .map((node: any) => `${node.namespace}/${node.name}`);
  } else {
    return null;
  }
  if (ingresses.length === 0) {
    return null;
  }
  return {
    query: { ingresses: ingresses.sort().join(","), services: [...new Set(services)].sort().join(",") },
    perContainer: false,
    batch: false,
    resources: {},
    count: 0,
  };
}

function podScope(resource: any, application: any, tree: any): Scope | null {
  const { kind } = resource;
  const { name, namespace } = resource.metadata;
  const query = { workloads: `${kind}/${namespace}/${name}` };
  if (kind === "Pod") {
    return {
      query,
      perContainer: true,
      batch: (resource.metadata.ownerReferences || []).some((owner: any) => owner.kind === "Job"),
      resources: resourcesOf(resource.spec, true),
      count: 1,
    };
  }
  if (WORKLOADS[kind]) {
    const { template } = kind === "CronJob" ? resource.spec.jobTemplate.spec : resource.spec;
    return {
      query,
      perContainer: false,
      batch: kind === "Job" || kind === "CronJob",
      // a Rollout may take its template from a Deployment
      resources: template?.spec ? resourcesOf(template.spec, false) : {},
      count: podCount(resource),
    };
  }
  // The application: its workloads, and the pods that no known workload owns.
  // In an app of apps the tab also opens on a child, whose pods are not in this tree.
  if (kind !== "Application" || name !== application.metadata.name) {
    return null;
  }
  const known = (node: any) => !!WORKLOADS[node.kind] && WORKLOADS[node.kind] === node.group;
  const nodes = (tree?.nodes || []).filter(
    (node: any) => (known(node) || (node.kind === "Pod" && !node.group)) && !(node.parentRefs || []).some(known)
  );
  if (nodes.length === 0) {
    return null;
  }
  return {
    query: { workloads: nodes.map((node: any) => `${node.kind}/${node.namespace}/${node.name}`).sort().join(",") },
    perContainer: false,
    batch: false,
    resources: {},
    count: 0,
  };
}

const UNITS: Record<string, number> = {
  n: 1e-9, u: 1e-6, m: 1e-3, k: 1e3, M: 1e6, G: 1e9, T: 1e12, P: 1e15, E: 1e18,
  Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3, Ti: 1024 ** 4, Pi: 1024 ** 5, Ei: 1024 ** 6,
};

export function parseQuantity(quantity: string | number): number {
  const [, value, unit] = /^([0-9.]+(?:[eE][+-]?[0-9]+)?)(.*)$/.exec(String(quantity)) || [];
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
