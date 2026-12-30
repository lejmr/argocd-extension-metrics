import * as http from "http";
import { AddressInfo } from "net";

// FakePrometheus answers every query with a flat line for each of the pods.
export class FakePrometheus {
  private server?: http.Server;

  constructor(private pods: string[]) {}

  async start(): Promise<string> {
    this.server = http.createServer((request, response) => {
      let body = "";
      request.on("data", (chunk) => (body += chunk));
      request.on("end", () => {
        const [start, end, step] = ["start", "end", "step"].map((name) => Number(new URLSearchParams(body).get(name)));
        const values: Array<[number, string]> = [];
        for (let time = start; time <= end; time += step) {
          values.push([time, "0.1"]);
        }
        const result = this.pods.map((pod) => ({ metric: { pod, container: pod }, values }));
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ status: "success", data: { resultType: "matrix", result } }));
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop() {
    this.server?.close();
  }
}
