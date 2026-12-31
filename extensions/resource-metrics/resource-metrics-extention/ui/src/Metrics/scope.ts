// Which pods, ingresses or volumes belong to the open resource.

import { claimsIn, isClaim, isIngress, isPod, isService, isWorkload, Node, ownedBy } from "./graph";

// Parameters for the server, which turns them into patterns of pod names or labels of an ingress controller:
// workloads and ingresses are "Kind/namespace/name" items, services are "namespace/name/port", claims are "namespace/name".
// With batch the pods are runs that come one after another instead of running all the time.
export type Scope = Record<string, string>;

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
  return claims.length ? { claims: list(claims) } : null;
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
  return { ingresses: list(ingresses), services: list(services) };
}

function podScope(resource: any, owned: Node[]): Scope | null {
  // The names of the pods follow from the topmost workload, also of those that are already gone.
  // A pod without a known workload is there for itself.
  const topmost = owned.filter((node) => (isWorkload(node) || isPod(node)) && !node.parentRefs?.some(isWorkload));
  if (topmost.length === 0) {
    return null;
  }
  const workloads = list(topmost.map((node) => `${node.kind}/${node.namespace}/${node.name}`));
  const { kind, metadata } = resource;
  const batch = [kind, ...(metadata.ownerReferences || []).map((owner: any) => owner.kind)].some((k) => k === "Job" || k === "CronJob");
  return batch ? { workloads, batch: "true" } : { workloads };
}
