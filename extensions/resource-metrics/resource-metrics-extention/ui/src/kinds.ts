// The kinds that have the Metrics tab, with their API groups. The server knows the names of their pods, see podNames in workloads.go.
export const WORKLOADS: Record<string, string> = {
  Deployment: "apps",
  ReplicaSet: "apps",
  StatefulSet: "apps",
  DaemonSet: "apps",
  CronJob: "batch",
  Job: "batch",
  Rollout: "argoproj.io",
};

// Both controllers changed the group and old clusters still use the other one.
export const INGRESSES: Record<string, string[]> = {
  Ingress: ["networking.k8s.io", "extensions"],
  IngressRoute: ["traefik.io", "traefik.containo.us"],
};

export const REGISTERED: Array<{ group: string; kind: string }> = [
  ...Object.entries(WORKLOADS).map(([kind, group]) => ({ group, kind })),
  ...Object.entries(INGRESSES).flatMap(([kind, groups]) => groups.map((group) => ({ group, kind }))),
  { group: "", kind: "Pod" },
  { group: "", kind: "PersistentVolumeClaim" },
  { group: "argoproj.io", kind: "Application" },
];
