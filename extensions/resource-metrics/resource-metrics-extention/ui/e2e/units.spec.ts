import { expect, test } from "@playwright/test";
import { ticksFor, unitOf } from "../src/Metrics/Usage/format";
import { parseQuantity, scopeOf } from "../src/Metrics/Usage/scope";
import { colorNames, foldOther, MAX_SERIES, OTHER, parseInterval, Series } from "../src/Metrics/Usage/series";
import { application, resource } from "./argocd";

// The functions behind the graphs. They need neither a browser nor a server.

test("quantities of Kubernetes", () => {
  const quantities: Array<[string | number, number]> = [
    ["100m", 0.1], ["1500000n", 0.0015], ["100u", 0.0001], [2, 2], ["1.5", 1.5],
    ["128Mi", 128 * 2 ** 20], ["1Pi", 2 ** 50], ["1G", 1e9], ["1e3", 1000], ["1e-1", 0.1], ["1E", 1e18],
  ];
  quantities.forEach(([quantity, value]) => expect(parseQuantity(quantity), String(quantity)).toBeCloseTo(value, 10));
});

test("intervals", () => {
  expect(["90m", "1h30m", "7d", "1.5h"].map(parseInterval)).toEqual([5400, 5400, 604800, 5400]);
  expect(() => parseInterval("soon")).toThrow("soon");
});

test("units", () => {
  expect(unitOf("cores").format(0.25)).toBe("250 m");
  expect(unitOf("bytes").format(1.5 * 2 ** 30)).toBe("1.5 GiB");
  expect(unitOf("req/s").format(12.34)).toBe("12.3 req/s");
});

test("ticks are round and reach the maximum", () => {
  for (const [max, base] of [[0.03, 1000], [7, 1000], [260, 1000], [3e8, 1024], [1, 1000]]) {
    const ticks = ticksFor(max, base);
    expect(ticks[0]).toBe(0);
    expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(max * (1 - 1e-9));
    expect(ticks.length).toBeLessThanOrEqual(6);
  }
});

test("pods without a color of their own are added up", () => {
  const series: Series[] = Array.from({ length: 12 }, (_, i) => ({ name: `web-${i}`, points: new Map([[0, i + 1]]) }));
  const data = { start: 0, end: 0, step: 30, series: { cpu: series }, errors: {} };
  const names = colorNames(data, [{ name: "cpu" }]);
  expect(names).toHaveLength(MAX_SERIES);
  const folded = foldOther(series, names);
  expect(folded[folded.length - 1]).toEqual({ name: OTHER, points: new Map([[0, 1 + 2 + 3 + 4 + 5]]) });
});

test("an application consists of its workloads and the pods without one", () => {
  const node = (group: string, kind: string, name: string, parentRefs: any[] = []) => ({ group, kind, name, namespace: "shop", parentRefs });
  const nodes = [
    node("apps", "Deployment", "web"),
    node("apps", "ReplicaSet", "web-7c9d8f6b5d", [{ group: "apps", kind: "Deployment" }]),
    node("", "Pod", "web-7c9d8f6b5d-x2x4z", [{ group: "apps", kind: "ReplicaSet" }]),
    node("", "Pod", "operated-0", [{ group: "example.com", kind: "Database" }]),
    node("", "ConfigMap", "settings"),
  ];
  expect(scopeOf({}, application, application, { nodes })?.query).toEqual({ workloads: "Deployment/shop/web,Pod/shop/operated-0" });
  // the tab is also open on a child of an app of apps, whose resources are not in this tree
  const child = { ...application, metadata: { ...application.metadata, name: "child" } };
  expect(scopeOf({}, child, application, { nodes })).toBeNull();
  expect(scopeOf({}, resource("Service", "web"), application, undefined)).toBeNull();
});
