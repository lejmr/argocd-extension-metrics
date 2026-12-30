import { getHeaders } from "../client";
import type { Scope } from "./scope";

export interface Series {
  name: string;
  points: Map<number, number>;
}

export interface UsageData {
  start: number;
  end: number;
  step: number;
  // by the name of the graph
  series: Record<string, Series[]>;
}

export const MAX_SERIES = 8;
export const OTHER = "other";
export const TOTAL = "all pods";

const STEPS = [30, 60, 120, 300, 600, 1800, 3600, 7200, 21600];
const MAX_POINTS = 350;

// "90m", "6h" or "7d" in seconds
export function parseInterval(interval: string): number {
  const units: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };
  const [, value, unit] = /^([0-9]+)([smhdw])$/.exec(interval) || [];
  return value ? Number(value) * units[unit] : 3600;
}

export function stepFor(seconds: number): number {
  // 120, 180, 288 and 336 points for 1h, 6h, 24h and 7d
  return STEPS.find((step) => seconds / step <= MAX_POINTS) || STEPS[STEPS.length - 1];
}

export async function loadUsage(
  { application, resource, rowName, graphs, scope, total, interval }: {
    application: any; resource: any; rowName: string; graphs: any[]; scope: Scope; total: boolean; interval: string;
  },
  signal: AbortSignal
): Promise<UsageData> {
  const seconds = parseInterval(interval);
  const step = stepFor(seconds);
  // the server aligns the points to the step, too
  const end = Math.floor(Date.now() / 1000 / step) * step;
  const applicationName = application.metadata.name;
  const project = application.spec?.project || "default";
  const query = new URLSearchParams({
    application_name: applicationName,
    project,
    workloads: scope.workloads.join(","),
    duration: `${seconds}s`,
    step: `${step}s`,
    end: String(end),
  });
  if (total) {
    query.set("total", "true");
  }
  if (scope.batch) {
    query.set("batch", "true");
  }
  const headers = getHeaders({ applicationName, applicationNamespace: application.metadata.namespace, project });
  const results = await Promise.all(
    graphs.map(async (graph) => {
      const response = await fetch(
        `/extensions/metrics/api/applications/${applicationName}/groupkinds/${resource.kind.toLowerCase()}/rows/${rowName}/graphs/${graph.name}?${query}`,
        { signal, headers }
      );
      if (!response.ok) {
        throw new Error(`the server answered ${response.status} ${response.statusText}`);
      }
      return ((await response.json()).data || []).map(({ metric, values }: any): Series => ({
        name: metric[graph.metricName] || TOTAL,
        points: new Map(
          values
            .map(([time, value]: [number, string]): [number, number] => [time, Number(value)])
            // a division by zero is a gap in the line
            .filter(([, value]: [number, number]) => Number.isFinite(value))
        ),
      })).filter((s: Series) => s.points.size > 0);
    })
  );
  return {
    start: end - seconds,
    end,
    step,
    series: Object.fromEntries(graphs.map((graph, i) => [graph.name, results[i]])),
  };
}

export const maxOf = (points: Map<number, number>) => Math.max(0, ...points.values());

// The names that get a color of their own. One order for all charts, so a pod keeps its color.
export function colorNames(data: UsageData, graphs: any[]): string[] {
  const names = [...new Set(Object.values(data.series).flat().map((s) => s.name))];
  if (names.length <= MAX_SERIES) {
    return names.sort();
  }
  const main = graphs.find((graph) => graph.resource === "memory") || graphs[0];
  const peaks = new Map<string, number>();
  data.series[main.name].forEach((s) => peaks.set(s.name, Math.max(peaks.get(s.name) || 0, maxOf(s.points))));
  const peak = (name: string) => peaks.get(name) || 0;
  return names.sort((a, b) => peak(b) - peak(a)).slice(0, MAX_SERIES - 1).sort().concat(OTHER);
}

export function foldOther(series: Series[], names: string[]): Series[] {
  const known = series
    .filter((s) => names.includes(s.name))
    .sort((a, b) => names.indexOf(a.name) - names.indexOf(b.name));
  const rest = series.filter((s) => !names.includes(s.name));
  if (rest.length === 0) {
    return known;
  }
  const points = new Map<number, number>();
  rest.forEach((s) => s.points.forEach((value, time) => points.set(time, (points.get(time) || 0) + value)));
  return known.concat({ name: OTHER, points: new Map([...points].sort((a, b) => a[0] - b[0])) });
}
