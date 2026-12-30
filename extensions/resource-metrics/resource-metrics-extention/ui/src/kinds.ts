// The kinds that have the Metrics tab, with their API groups. The server knows the names of their pods, see podNames.
export const WORKLOADS: Record<string, string> = {
  Deployment: "apps",
  ReplicaSet: "apps",
  StatefulSet: "apps",
  DaemonSet: "apps",
  CronJob: "batch",
  Job: "batch",
  Rollout: "argoproj.io",
};

export const REGISTERED: Array<{ group: string; kind: string }> = [
  ...Object.entries(WORKLOADS).map(([kind, group]) => ({ group, kind })),
  { group: "", kind: "Pod" },
  { group: "argoproj.io", kind: "Application" },
];
