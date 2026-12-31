const UNITS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };
const STEPS = [60, 120, 300, 600, 1800, 3600];
const MAX_POINTS = 720;

// The seconds between two points: a minute, and more for long intervals such as "7d", which would have thousands of points.
export function stepFor(interval: string): number {
  const seconds = [...interval.matchAll(/([0-9.]+)([smhdw])/g)].reduce((sum, [, value, unit]) => sum + Number(value) * UNITS[unit], 0);
  return STEPS.find((step) => seconds / step <= MAX_POINTS) || STEPS[STEPS.length - 1];
}
