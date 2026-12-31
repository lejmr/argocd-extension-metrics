// What belongs to the open resource: Argo CD knows the owner of every object of an application, so the metrics
// of a pod or a volume count for everything above it, up to the application.

import { INGRESSES, WORKLOADS } from "../../kinds";

export interface Node {
  // left out for the core kinds
  group?: string;
  kind: string;
  namespace?: string;
  name: string;
  parentRefs?: Node[];
}

const isCore = (node: Node, kind: string) => node.kind === kind && !node.group;
const same = (a: Node, b: Node) =>
  a.kind === b.kind && a.name === b.name && (a.namespace || "") === (b.namespace || "") && (a.group || "") === (b.group || "");

export const isWorkload = (node: Node) => !!WORKLOADS[node.kind] && WORKLOADS[node.kind] === node.group;
export const isIngress = (node: Node) => !!INGRESSES[node.kind]?.includes(node.group || "");
export const isPod = (node: Node) => isCore(node, "Pod");
export const isService = (node: Node) => isCore(node, "Service");
export const isClaim = (node: Node) => isCore(node, "PersistentVolumeClaim");

export function nodeOf({ apiVersion, kind, metadata }: any): Node {
  const [group, version] = (apiVersion || "").split("/");
  return { group: version ? group : "", kind, namespace: metadata.namespace, name: metadata.name };
}

// The resource and everything that it owns, directly or not.
export function ownedBy(resource: any, application: any, tree: any): Node[] {
  const nodes: Node[] = tree?.nodes || [];
  const root = nodeOf(resource);
  if (root.kind === "Application") {
    // in an app of apps the tab also opens on a child, whose objects are not in this tree
    return root.name === application.metadata.name ? nodes : [];
  }
  const found = [root];
  // the list grows while it is read
  for (const owner of found) {
    found.push(...nodes.filter((node) => node.parentRefs?.some((ref) => same(ref, owner)) && !found.some((f) => same(f, node))));
  }
  return found;
}

// The volumes that the manifest of a pod or workload names; the tree does not know them.
export function claimsIn({ kind, metadata, spec }: any): string[] {
  const { template, volumeClaimTemplates = [] } = (kind === "CronJob" ? spec?.jobTemplate?.spec : spec) || {};
  const volumes = (kind === "Pod" ? spec : template?.spec)?.volumes || [];
  return [
    ...volumes.filter((volume: any) => volume.persistentVolumeClaim).map((volume: any) => volume.persistentVolumeClaim.claimName),
    // a StatefulSet makes a claim for every pod, the server puts the number of the pod in place of the star
    ...volumeClaimTemplates.map((claim: any) => `${claim.metadata.name}-${metadata.name}-*`),
  ].map((name) => `${metadata.namespace}/${name}`);
}
