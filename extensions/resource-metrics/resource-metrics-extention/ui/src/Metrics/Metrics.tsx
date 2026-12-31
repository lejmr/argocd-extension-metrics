/* eslint-disable jsx-a11y/anchor-is-valid */
import * as React from "react";
import { useState, useEffect } from "react";

import ChartWrapper from "./Chart/ChartWrapper";
import "./Metrics.scss";
import { getDashBoard } from "./client";
import { scopeOf } from "./scope";
import { stepFor } from "./step";

export const Metrics = ({
  application,
  resource,
  tree,
  events,
  duration,
  setHasMetrics,
  isLoading,
  setIsLoading,
  setIntervals,
}: any) => {
  const resourceName =
    resource.kind === "Application" ? "" : resource?.metadata?.name;
  const [dashboard, setDashboard] = useState<any>({});
  const [filterChart, setFilterChart] = useState<any>({});
  const [highlight, setHighlight] = useState<any>({});

  const [selectedTab, setSelectedTab] = useState<string>("");

  const namespace = resource?.metadata?.namespace || "";
  const applicationName = application?.metadata?.name || "";
  const applicationNamespace = application?.metadata?.namespace || "";
  const project = application?.spec?.project || "";
  const uid = application?.metadata?.uid || "";
  const step = stepFor(duration);
  // An application without an ingress does not need the tab for it, nor a workload without a volume its graphs.
  // The tree may come later than the dashboard.
  const rows: any[] = (dashboard?.rows || []).filter(
    (row: any) => !row.scope || scopeOf(row, resource, application, tree)
  );
  const tabs: string[] = (dashboard?.tabs || []).filter(
    (tab: string) => rows.some((row) => row.tab === tab) || !dashboard.rows?.some((row: any) => row.tab === tab)
  );
  // one tab that is left is not worth a button
  const hasTabs = tabs.length > 1 || (tabs.length === 1 && dashboard.tabs.length === 1);

  useEffect(() => {
    getDashBoard({
      applicationName,
      applicationNamespace,
      resourceType: resource.kind,
      project,
    })
      .then((response) => {
        if (response.status > 399) {
          throw new Error("No metrics");
        }
        return response.json();
      })
      .then((data: any) => {
        setIsLoading(false);
        setHasMetrics(true);
        setDashboard(data);
        setIntervals(data?.intervals || []);
        if (data?.tabs?.length) {
          setSelectedTab(data.tabs[0]);
        }
      })
      .catch((err) => {
        setHasMetrics(false);
        setIsLoading(false);
        console.error("res.data", err);
      });
  }, [applicationName, applicationNamespace, project, resource.kind]);

  return (
    <div>
      {hasTabs && (
        <div className="application-metrics__Tabs">
          {tabs.map((tab: string) => {
            return (
              <div
                className={`application-metrics__Tab ${selectedTab === tab ? "active" : ""
                  }`}
                onClick={() => {
                  setSelectedTab(tab);
                }}
                key={tab}
              >
                {tab}
              </div>
            );
          })}
          {rows.some((row) => !tabs.includes(row.tab)) && (
              <div
                className={`application-metrics__Tab ${selectedTab === "More" ? "active" : ""
                  }`}
                onClick={() => {
                  setSelectedTab("More");
                }}
                key={"More"}
              >
                More
              </div>
            )}
        </div>
      )}

      {!isLoading &&
        dashboard?.rows &&
        hasTabs &&
        !rows.some((row) => tabs.includes(row.tab) || selectedTab === "More") && (
          <p>
            No charts assigned to the <strong>{selectedTab}</strong> tab.
          </p>
        )}

      {rows.map((row) => {
        if (
          hasTabs &&
          row?.tab !== selectedTab &&
          !(!row?.tab && selectedTab === "More")
        ) {
          return <></>;
        }
        // the server turns it into the {{.namespaces}}, {{.pods}} and other variables of the queries
        const selection = `${new URLSearchParams(scopeOf(row, resource, application, tree) || {})}`;
        return (
          <>
            <div className="application-metrics">
              <span className="application-metrics__RowTitle">{row.title}</span>
            </div>
            <div className="application-metrics__ChartContainerFlex">
              {row?.graphs?.map((graph: any) => {
                const url = `/extensions/metrics/api/applications/${applicationName}/groupkinds/${resource.kind.toLowerCase()}/rows/${row.name
                  }/graphs/${graph.name
                  }?name=${resourceName || applicationName}.*&namespace=${namespace}&application_name=${applicationName}&project=${project}&uid=${uid}&duration=${duration}&step=${step}s`;
                return (
                  <ChartWrapper
                    applicationName={applicationName}
                    filterChart={filterChart}
                    setFilterChart={setFilterChart}
                    highlight={highlight}
                    setHighlight={setHighlight}
                    events={events}
                    queryPath={url}
                    selection={selection}
                    step={step}
                    resource={resource}
                    groupBy={graph.metricName}
                    name={resourceName}
                    yUnit={graph.yAxisUnit || ""}
                    valueRounding={graph.valueRounding || 10}
                    labelKey={graph.title}
                    metric={graph.name}
                    graphType={graph.graphType}
                    project={project}
                    applicationNamespace={applicationNamespace}
                    title={graph.title}
                    description={graph.description}
                  />
                );
              })}
            </div>
          </>
        );
      })}
    </div>
  );
};

export default Metrics;
