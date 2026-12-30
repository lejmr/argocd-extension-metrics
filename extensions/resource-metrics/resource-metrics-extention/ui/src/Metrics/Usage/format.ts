const trim = (value: number) =>
  (value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2))
    .replace(/(\.\d*?)0+$/, "$1")
    .replace(/\.$/, "");

function scaled(value: number, base: number, units: string[]): string {
  let i = 0;
  while (value >= base && i < units.length - 1) {
    value /= base;
    i += 1;
  }
  return `${trim(value)} ${units[i]}`;
}

export interface Unit {
  base: number;
  format: (value: number) => string;
}

// by yAxisUnit of the graph
const UNITS: Record<string, Unit> = {
  cores: { base: 1000, format: (v) => (v >= 1 ? `${trim(v)} cores` : `${trim(v * 1000)} m`) },
  bytes: { base: 1024, format: (v) => scaled(v, 1024, ["B", "KiB", "MiB", "GiB", "TiB"]) },
  "bytes/s": { base: 1000, format: (v) => scaled(v, 1000, ["B/s", "kB/s", "MB/s", "GB/s"]) },
  s: { base: 1000, format: (v) => (v >= 1 ? `${trim(v)} s` : `${trim(v * 1000)} ms`) },
};

export const unitOf = (name: string): Unit =>
  UNITS[name] || { base: 1000, format: (v) => `${trim(v)} ${name || ""}`.trim() };

export function ticksFor(max: number, base: number): number[] {
  const unit = Math.pow(base, Math.max(0, Math.floor(Math.log(max) / Math.log(base))));
  const scale = max < 1 ? 1 : unit;
  const raw = max / scale / 4;
  const power = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = ([1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) || 10 * power) * scale;
  const count = Math.ceil(max / step - 1e-9);
  return Array.from({ length: count + 1 }, (_, i) => i * step);
}

const pad = (n: number) => String(n).padStart(2, "0");
export const clock = (date: Date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`;
export const day = (date: Date) => date.toLocaleDateString(undefined, { day: "numeric", month: "numeric" });
