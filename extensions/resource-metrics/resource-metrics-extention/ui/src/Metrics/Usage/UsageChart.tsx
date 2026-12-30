import * as React from "react";
import { useEffect, useRef, useState } from "react";
import { clock, day, ticksFor, unitOf } from "./format";
import { maxOf, OTHER, Series, UsageData } from "./series";
import type { References } from "./scope";

const BOX = { left: 66, right: 10, top: 12, bottom: 22, height: 170 };
const NAME_TAIL = 6;

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

function useWidth(): [React.RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

// the pods of a workload share one value, stored under the empty name
const referenceFor = (values: Record<string, number | undefined>, name: string) =>
  "" in values && name !== OTHER ? values[""] : values[name];

// Limit or request as a line, only when it is the same for every series and does not flatten the data.
function referenceLines(series: Series[], references: References, peak: number) {
  return Object.entries(references).flatMap(([label, values]) => {
    const each = series.map((s) => referenceFor(values, s.name));
    const value = each[0];
    return value && each.every((v) => v === value) && value <= peak * 3 ? [{ label, value }] : [];
  });
}

export const UsageChart = ({ graph, by, series, references, data, names, error, empty, hover, setHover }: {
  graph: any;
  by: string;
  series: Series[];
  references: References;
  data: UsageData;
  names: string[];
  error?: string;
  empty: string;
  hover: number | null;
  setHover: (time: number | null) => void;
}) => {
  const [ref, width] = useWidth();
  const { start, end, step } = data;
  const { base, format } = unitOf(graph.yAxisUnit);
  const peak = Math.max(0, ...series.map((s) => maxOf(s.points)));
  const lines = referenceLines(series, references, peak);
  const ticks = ticksFor(Math.max(peak, ...lines.map((l) => l.value)) || 1, base);
  const top = ticks[ticks.length - 1];

  const plotWidth = Math.max(10, width - BOX.left - BOX.right);
  const plotHeight = BOX.height - BOX.top - BOX.bottom;
  const x = (time: number) => BOX.left + ((time - start) / (end - start)) * plotWidth;
  const y = (value: number) => BOX.top + plotHeight - (value / top) * plotHeight;
  const color = (name: string) => `var(--usage-series-${names.indexOf(name) + 1})`;

  const path = (points: Map<number, number>) => {
    let previous: number | null = null;
    let d = "";
    points.forEach((value, time) => {
      const point = `${x(time).toFixed(1)} ${y(value).toFixed(1)}`;
      // zero-length segment with a round cap: a lone sample stays visible as a dot
      d += previous !== null && time - previous <= step * 1.5 ? `L${point}` : `M${point}h0`;
      previous = time;
    });
    return d;
  };

  const timeTicks = [0, 1, 2, 3, 4].map((i) => start + (i * (end - start)) / 4);
  const timeLabel = (time: number) => (end - start > 86400 ? day : clock)(new Date(time * 1000));
  const clamp = (time: number) => Math.min(end, Math.max(start, Math.round((time - start) / step) * step + start));
  const onPointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const { left } = event.currentTarget.getBoundingClientRect();
    setHover(clamp(start + ((event.clientX - left - BOX.left) / plotWidth) * (end - start)));
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    const direction = ({ ArrowLeft: -1, ArrowRight: 1 } as Record<string, number>)[event.key];
    if (direction) {
      event.preventDefault();
      event.stopPropagation();
      setHover(clamp((hover === null ? end : hover) + direction * step));
    }
  };

  const hoverDate = hover !== null && new Date(hover * 1000);
  const extra = Object.entries(references).filter(([, values]) =>
    series.some((s) => referenceFor(values, s.name) !== undefined)
  );
  const cell = (value: number | undefined) => (value === undefined ? "–" : format(value));

  return (
    <section className="usage-metrics__chart">
      <header title={graph.description || undefined}>
        <strong>{graph.title}</strong>
        <span>{hoverDate ? `${day(hoverDate)} ${clock(hoverDate)}` : ""}</span>
      </header>
      <div ref={ref} className="usage-metrics__plot">
        {series.length === 0 && <div className="usage-metrics__empty" role={error ? "alert" : undefined}>{error || empty}</div>}
        {series.length > 0 && width > 0 && (
          <svg
            width={width}
            height={BOX.height}
            role="img"
            tabIndex={0}
            aria-label={`${graph.title}, values are in the table below`}
            onPointerMove={onPointerMove}
            onPointerLeave={() => setHover(null)}
            onBlur={() => setHover(null)}
            onKeyDown={onKeyDown}
          >
            {ticks.map((tick) => (
              <g key={tick}>
                <line
                  className={tick === 0 ? "usage-metrics__axis" : "usage-metrics__grid"}
                  x1={BOX.left} x2={width - BOX.right} y1={y(tick)} y2={y(tick)}
                />
                <text x={BOX.left - 6} y={y(tick) + 4} textAnchor="end">{tick === 0 ? "0" : format(tick)}</text>
              </g>
            ))}
            {timeTicks.map((time, i) => (
              <text key={time} x={x(time)} y={BOX.height - 5} textAnchor={i === 0 ? "start" : i === 4 ? "end" : "middle"}>
                {timeLabel(time)}
              </text>
            ))}
            {lines.map(({ label, value }) => (
              <g key={label}>
                <line className="usage-metrics__reference" x1={BOX.left} x2={width - BOX.right} y1={y(value)} y2={y(value)} />
                <text x={width - BOX.right} y={y(value) - 4} textAnchor="end">{`${label} ${format(value)}`}</text>
              </g>
            ))}
            {series.map((s) => (
              <path key={s.name} className="usage-metrics__line" d={path(s.points)} style={{ stroke: color(s.name) }} />
            ))}
            {hover !== null && (
              <line className="usage-metrics__axis" x1={x(hover)} x2={x(hover)} y1={BOX.top} y2={BOX.top + plotHeight} />
            )}
            {hover !== null &&
              series.filter((s) => s.points.has(hover)).map((s) => (
                <circle key={s.name} r={4} cx={x(hover)} cy={y(s.points.get(hover))} style={{ fill: color(s.name) }} />
              ))}
          </svg>
        )}
      </div>
      {series.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>{by}</th>
              <th>{hover === null ? "Now" : "At cursor"}</th>
              <th>Average</th>
              <th>Max</th>
              {graph.showCount && <th>Count</th>}
              {extra.map(([label]) => <th key={label}>{label}</th>)}
            </tr>
          </thead>
          <tbody>
            {series.map((s) => {
              const values = [...s.points.values()];
              return (
                <tr key={s.name}>
                  <td title={s.name}>
                    <div>
                      <i style={{ background: color(s.name) }} />
                      {/* pods of one workload differ only at the end of the name, so the ellipsis goes before it */}
                      <span>{s.name.slice(0, -NAME_TAIL)}</span>
                      {s.name.slice(-NAME_TAIL)}
                    </div>
                  </td>
                  {/* a pod that is gone has no "now" */}
                  <td><strong>{cell(s.points.get(hover === null ? end : hover))}</strong></td>
                  <td>{cell(sum(values) / values.length)}</td>
                  <td>{cell(maxOf(s.points))}</td>
                  {graph.showCount && <td>{Math.round(sum(values) * step).toLocaleString()}</td>}
                  {extra.map(([label, limits]) => <td key={label}>{cell(referenceFor(limits, s.name))}</td>)}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
};

export default UsageChart;
