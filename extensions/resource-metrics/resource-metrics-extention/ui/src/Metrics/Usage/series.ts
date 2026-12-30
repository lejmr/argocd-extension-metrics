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
  errors: Record<string, string>;
}

export const MAX_SERIES = 8;
export const OTHER = "other";
export const TOTAL = "all pods";
// The runs of a job come one after another, so their memory is not added up.
export const LARGEST = "largest pod";

const STEPS = [30, 60, 120, 300, 600, 1800, 3600, 7200, 21600];
const MAX_POINTS = 350;

// Proxies such as nginx accept 8 kB by default, and the headers with the cookie are not far from it.
const MAX_QUERY = 4000;

// "90m", "1h30m" or "7d" in seconds
export function parseInterval(interval: string): number {
  const units: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };
  if (!/^([0-9.]+[smhdw])+$/.test(interval)) {
    throw new Error(`unknown interval "${interval}"`);
  }
  return [...interval.matchAll(/([0-9.]+)([smhdw])/g)].reduce((sum, [, value, unit]) => sum + Number(value) * units[unit], 0);
}

export function stepFor(seconds: number): number {
  // 120, 180, 288 and 336 points for 1h, 6h, 24h and 7d
  return STEPS.find((step) => seconds / step <= MAX_POINTS) || STEPS[STEPS.length - 1];
}

// The server answers with a JSON string or {"error": "..."}, a proxy in front of it with anything.
async function reasonOf(response: Response): Promise<string> {
  const answer = await response.json().catch((): null => null);
  const reason = typeof answer === "string" ? answer : answer?.error;
  return reason || `the server answered ${response.status} ${response.statusText}`;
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
  const headers: Record<string, string> = getHeaders({ applicationName, applicationNamespace: application.metadata.namespace, project });
  // the workloads of a large application do not fit into a URL
  const selection = new URLSearchParams(scope.query);
  const post = `${query}&${selection}`.length > MAX_QUERY;
  const parameters = post ? `${query}` : `${query}&${selection}`;
  const request = post ? { method: "POST", body: selection, signal, headers } : { signal, headers };
  const errors: Record<string, string> = {};
  const results = await Promise.all(
    graphs.map(async (graph) => {
      const response = await fetch(
        `/extensions/metrics/api/applications/${applicationName}/groupkinds/${resource.kind.toLowerCase()}/rows/${rowName}/graphs/${graph.name}?${parameters}`,
        request
      );
      if (!response.ok) {
        errors[graph.name] = await reasonOf(response);
        return [];
      }
      const nameless = scope.batch && graph.resource === "memory" ? LARGEST : TOTAL;
      return ((await response.json()).data || []).map(({ metric, values }: any): Series => ({
        name: metric[graph.metricName] || nameless,
        points: new Map(
          values
            .map(([time, value]: [number, string]): [number, number] => [time, Number(value)])
            // a division by zero is a gap in the line
            .filter(([, value]: [number, number]) => Number.isFinite(value))
        ),
      })).filter((s: Series) => s.points.size > 0);
    })
  );
  if (Object.keys(errors).length === graphs.length) {
    throw new Error(errors[graphs[0].name]);
  }
  return {
    errors,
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
