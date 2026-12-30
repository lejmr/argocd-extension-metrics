import * as http from "http";
import { AddressInfo } from "net";

export interface Series {
  metric: string;
  labels: Record<string, string>;
  // what the expression around the metric gives, for example the rate of a counter
  value: number;
  // the part of the time range, from 0 to 1, after which the series ends
  until?: number;
}

type Result = { labels: Record<string, string>; value: number; until?: number };

const SELECTOR = /(\w+)\{((?:[^"}]|"(?:\\.|[^"\\])*")*)\}/g;
const MATCHER = /(\w+)\s*(=~|!=|=)\s*("(?:\\.|[^"\\])*")/g;

// FakePrometheus understands the selectors of a query, its first "by (label)" and a number that divides it, nothing else:
// it finds the series, adds them up by the label and answers with a flat line.
export class FakePrometheus {
  queries: string[] = [];
  // a message for a query that should fail
  fail: (query: string) => string | undefined = () => undefined;
  unknownFunctions: string[] = [];
  private replies: Array<{ pattern: RegExp; reply: (found: Series[]) => Result[] }> = [];
  private server?: http.Server;

  constructor(public series: Series[] = []) {}

  // reply answers the queries that need more than a sum
  reply(pattern: RegExp, reply: (found: Series[]) => Result[]) {
    this.replies.push({ pattern, reply });
  }

  async start(): Promise<string> {
    this.server = http.createServer((request, response) => {
      let body = "";
      request.on("data", (chunk) => (body += chunk));
      request.on("end", () => {
        const url = new URL(request.url!, "http://prometheus");
        const params = new URLSearchParams(body || url.search);
        const [status, answer] = this.answer(params);
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(answer));
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop() {
    this.server?.close();
  }

  private answer(params: URLSearchParams): [number, unknown] {
    const query = params.get("query") || "";
    this.queries.push(query);
    const unknown = this.unknownFunctions.find((name) => query.includes(`${name}(`));
    if (unknown) {
      return [400, { status: "error", errorType: "bad_data", error: `unknown function with name "${unknown}"` }];
    }
    const error = this.fail(query);
    if (error) {
      return [422, { status: "error", errorType: "execution", error }];
    }
    const [start, end, step] = ["start", "end", "step"].map((name) => Number(params.get(name)));
    const result = this.evaluate(query).map(({ labels, value, until = 1 }) => {
      const values: Array<[number, string]> = [];
      for (let time = start; time <= start + (end - start) * until; time += step) {
        values.push([time, String(value)]);
      }
      return { metric: labels, values };
    });
    return [200, { status: "success", data: { resultType: "matrix", result } }];
  }

  private evaluate(query: string): Result[] {
    const found = this.select(query);
    const special = this.replies.find(({ pattern }) => pattern.test(query));
    if (special) {
      return special.reply(found);
    }
    const by = /by\s*\((\w+)\)/.exec(query)?.[1];
    const divisor = Number(/\/ (\d+)$/.exec(query)?.[1] || 1);
    const groups = new Map<string, Result>();
    found.forEach(({ labels, value, until }) => {
      const key = by ? labels[by] || "" : "";
      const group = groups.get(key);
      groups.set(key, { labels: by ? { [by]: key } : {}, value: value / divisor + (group?.value || 0), until });
    });
    return [...groups.values()];
  }

  private select(query: string): Series[] {
    const selectors = [...query.matchAll(SELECTOR)].map(([, metric, matchers]) => ({
      metric,
      matchers: [...matchers.matchAll(MATCHER)].map(([, label, operator, text]) => ({ label, operator, text: JSON.parse(text) })),
    }));
    return this.series.filter((series) =>
      selectors.some(
        ({ metric, matchers }) =>
          metric === series.metric &&
          matchers.every(({ label, operator, text }) => {
            const value = series.labels[label] || "";
            return operator === "=~" ? new RegExp(`^(?:${text})$`).test(value) : (value === text) === (operator === "=");
          })
      )
    );
  }
}
