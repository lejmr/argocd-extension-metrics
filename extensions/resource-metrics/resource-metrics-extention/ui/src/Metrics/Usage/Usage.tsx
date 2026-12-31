import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import { scopeOf, Scope, timesPods } from "./scope";
import { colorNames, foldOther, loadUsage, UsageData } from "./series";
import UsageChart from "./UsageChart";
import "./Usage.scss";

const REFRESH_MS = 60000;

// A row of graphs with graphType "usage": the pods of a workload or of the whole application,
// as one sum or one by one, together with their requests and limits.
export const Usage = ({ application, resource, tree, row, interval }: any) => {
  const scope = scopeOf(row, resource, application, tree);
  if (!scope) {
    return row.scope === "ingress"
      ? <p>No ingress here.</p>
      : <p>No pods to measure here. Open the application, a workload or a pod.</p>;
  }
  return <UsageCharts application={application} resource={resource} row={row} interval={interval} scope={scope} />;
};

const UsageCharts = ({ application, resource, row, interval, scope }: {
  application: any; resource: any; row: any; interval: string; scope: Scope;
}) => {
  const [split, setSplit] = useState(false);
  const [state, setState] = useState<{ data: UsageData | null; error: string | null }>({ data: null, error: null });
  const [hover, setHover] = useState<number | null>(null);
  const graphs: any[] = row.graphs;
  const canTotal = !scope.perContainer && graphs.every((graph) => graph.totalQueryExpression);
  const total = canTotal && !split;

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () =>
      loadUsage({ application, resource, rowName: row.name, graphs, scope, total, interval }, controller.signal).then(
        (data) => !controller.signal.aborted && setState({ data, error: null }),
        (error) => !controller.signal.aborted && setState((old) => ({ data: old.data, error: error.message }))
      );
    setHover(null);
    setState({ data: null, error: null });
    refresh();
    const timer = setInterval(() => !document.hidden && refresh(), REFRESH_MS);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [application.metadata.name, resource.kind, row, JSON.stringify(scope.query), scope.batch, total, interval]);

  const { data, error } = state;
  const view = useMemo(() => {
    if (!data) {
      return null;
    }
    const names = colorNames(data, graphs);
    return { names, series: graphs.map((graph) => foldOther(data.series[graph.name], names)) };
  }, [data]);

  const empty = row.scope === "ingress"
    ? "No requests in this time range, or Prometheus does not scrape the ingress controller"
    : row.scope === "volumes"
    ? "The kubelet does not measure these volumes, for example those of the type hostPath, or Prometheus does not scrape it"
    : scope.batch ? "No data. Runs of a few seconds can end before they are measured." : "No data in this time range";
  const button = (label: string, pressed: boolean, onClick: () => void) => (
    <button type="button" aria-pressed={pressed} onClick={onClick}>{label}</button>
  );

  return (
    <div className="usage-metrics">
      {row.title && <h5>{row.title}</h5>}
      {/* also without the buttons it keeps the graphs below the intervals */}
      <nav>
        {canTotal && button("Total", !split, () => setSplit(false))}
        {canTotal && button(`By ${graphs[0].metricName}`, split, () => setSplit(true))}
      </nav>
      {error && <p role="alert">Metrics could not be loaded: {error}</p>}
      {!data && !error && <p>Loading metrics…</p>}
      {data && view && (
        <div className="usage-metrics__charts">
          {graphs.map((graph, i) => {
            const references = scope.resources[graph.resource] || {};
            return (
              <UsageChart
                key={graph.name}
                graph={graph}
                by={total ? "" : graph.metricName}
                series={view.series[i]}
                references={total ? timesPods(references, scope.batch && graph.resource === "memory" ? 1 : scope.count) : references}
                data={data}
                names={view.names}
                error={data.errors[graph.name]}
                empty={empty}
                hover={hover}
                setHover={setHover}
              />
            );
          })}
        </div>
      )}
    </div>
  );
};

export default Usage;
