import { execFileSync } from "child_process";
import * as path from "path";

export const SERVER = path.join(__dirname, "../dist/e2e-metrics-server");

export default function buildServer() {
  const root = path.join(__dirname, "../../../../..");
  execFileSync("go", ["build", "-o", SERVER, "./cmd"], { cwd: root, stdio: "inherit" });
}
