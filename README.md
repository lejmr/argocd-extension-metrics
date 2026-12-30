# Screenshots of the stack

What each branch of the stack adds to the Metrics tab. The data are made up. This branch is only for the pictures, so they do not end up in the diff of a branch.

## 1. [`stack/1-resource-kinds`](../../tree/stack/1-resource-kinds): the tab on more kinds

A StatefulSet did not have the Metrics tab at all. The same goes for DaemonSets, ReplicaSets, CronJobs and Jobs.

![StatefulSet](1-statefulset.png)

## 2. [`stack/2-exact-pods`](../../tree/stack/2-exact-pods): only the pods of the workload

Before, the Deployment `web` also showed the pod of `web-stage`:

![Before](2-before.png)

After, with `"victoriaMetrics": true` in the provider:

![After](2-after.png)

## 3. [`stack/3-usage-graphs`](../../tree/stack/3-usage-graphs): usage graphs

One sum with requests and limits, or every pod including the ones that a rollout replaced. The graphs are still set up in `config.json`.

![Total](3-deployment-total.png)

![By pod](3-deployment-by-pod.png)

## 4. [`stack/4-built-in-dashboard`](../../tree/stack/4-built-in-dashboard): works without configuration

The whole application, with no `config.json`:

![Application](4-application.png)

![Application by pod](4-application-by-pod.png)

## 5. [`stack/5-custom-tabs`](../../tree/stack/5-custom-tabs): your own tabs

![Own tab](5-own-tab.png)

## 6. [`stack/6-ingress-tab`](../../tree/stack/6-ingress-tab): requests of an ingress

On an Ingress:

![Ingress](6-ingress.png)

On an application that has one:

![Application](6-application.png)

## 7. [`stack/7-victoriametrics`](../../tree/stack/7-victoriametrics): jobs on a small VictoriaMetrics

A CronJob that runs every five minutes, over seven days, with 32 MiB of memory for VictoriaMetrics. Before:

![Before](7-before.png)

After, with `"victoriaMetrics": true` in the provider:

![After](7-after.png)
