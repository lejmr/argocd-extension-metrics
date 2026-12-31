// Proxies such as nginx accept 8 kB by default, and the headers with the cookie are not far from it.
const MAX_URL = 4000;

//Wrapper for fetch. The selection is part of the query; the one of a large application does not fit into a URL and goes to the body.
export const apiCall = (url: string, headers: Record<string, string>, selection = "") => {
  const request = url.length + selection.length > MAX_URL
    ? fetch(url, { method: "POST", headers, body: new URLSearchParams(selection) })
    : fetch(selection ? `${url}&${selection}` : url, { headers });
  return request
    .then((res) => res.json())
    .then((res) => res)
    .catch((err) => {
      throw err;
    });
};

// This function is making an api call to argocd api-server, which invokes the metrics extension to retrieve the dashboard configuration based on resource Kind.
export function getDashBoard({
  applicationName,
  applicationNamespace,
  resourceType,
  project,
}: {
  applicationName: string;
  applicationNamespace: string;
  resourceType: string;
  project: string;
}) {
  const url = `/extensions/metrics/api/applications/${applicationName}/groupkinds/${resourceType.toLowerCase()}/dashboards`;
  return fetch(url, {
    headers: getHeaders({ applicationName, applicationNamespace, project }),
  })
    .then((response) => response)
    .catch((err) => {
      throw err;
    });
}

//Creates and returns the custom headers needed for the argocd extensions.
export function getHeaders({
  applicationName,
  applicationNamespace,
  project,
}: {
  applicationName: string;
  applicationNamespace: string;
  project: string;
}) {
  const argocdApplicationName = `${applicationNamespace}:${applicationName}`;
  return {
    "Argocd-Application-Name": `${argocdApplicationName}`,
    "Argocd-Project-Name": `${project}`,
  };
}