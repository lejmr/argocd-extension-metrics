// Which pods, ingresses or volumes belong to the open resource, and what the pods request.

import { claimsIn, isClaim, isIngress, isPod, isService, isWorkload, Node, nodeOf, ownedBy } from "./graph";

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

const NOTHING: Omit<Scope, "query"> = { perContainer: false, batch: false, resources: {}, count: 0 };
const list = (items: string[]) => [...new Set(items)].sort().join(",");

// Null means that there is nothing to show.
export function scopeOf(row: any, resource: any, application: any, tree: any): Scope | null {
  const owned = ownedBy(resource, application, tree);
  switch (row.scope) {
    case "ingress":
      return ingressScope(resource, owned);
    case "volumes":
      return volumeScope(resource, owned);
    default:
      return podScope(resource, owned);
  }
}

function volumeScope(resource: any, owned: Node[]): Scope | null {
  const claims = owned.filter(isClaim).map((node) => `${node.namespace}/${node.name}`).concat(claimsIn(resource));
  return claims.length ? { ...NOTHING, query: { claims: list(claims) } } : null;
}

function ingressScope({ kind, metadata: { namespace }, spec }: any, owned: Node[]): Scope | null {
  const ingresses = owned.filter(isIngress).map((node) => `${node.kind}/${node.namespace}/${node.name}`);
  if (ingresses.length === 0) {
    return null;
  }
  let services = owned.filter(isService).map((node) => `${node.namespace}/${node.name}`);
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
  }
  return { ...NOTHING, query: { ingresses: list(ingresses), services: list(services) } };
}

function podScope(resource: any, owned: Node[]): Scope | null {
  // The names of the pods follow from the topmost workload, also of those that are already gone.
  // A pod without a known workload is there for itself.
  const topmost = owned.filter((node) => (isWorkload(node) || isPod(node)) && !node.parentRefs?.some(isWorkload));
  if (topmost.length === 0) {
    return null;
  }
  const scope = { ...NOTHING, query: { workloads: list(topmost.map((node) => `${node.kind}/${node.namespace}/${node.name}`)) } };
  const { kind, spec, metadata } = resource;
  if (isPod(nodeOf(resource))) {
    const batch = (metadata.ownerReferences || []).some((owner: any) => owner.kind === "Job");
    return { ...scope, perContainer: true, batch, resources: resourcesOf(spec, true), count: 1 };
  }
  if (isWorkload(nodeOf(resource))) {
    const { template } = kind === "CronJob" ? spec.jobTemplate.spec : spec;
    return {
      ...scope,
      batch: kind === "Job" || kind === "CronJob",
      // a Rollout may take its template from a Deployment
      resources: template?.spec ? resourcesOf(template.spec, false) : {},
      count: podCount(resource),
    };
  }
  return scope;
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
