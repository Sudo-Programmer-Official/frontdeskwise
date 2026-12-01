import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { config as loadDotenv } from "dotenv";

type GateStatus = "PASS" | "FAIL" | "SKIPPED_REQUIRED";

type GateComponent = {
  key: string;
  dimension: "tests" | "builds" | "certifications" | "isolation" | "release_automation";
  command: string[];
};

type GateResult = GateComponent & {
  status: GateStatus;
  exitCode: number | null;
  durationMs: number;
  outputTail: string;
};

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const apiDotenv: Record<string, string> = {};
loadDotenv({ path: join(repoRoot, "apps/api/.env"), processEnv: apiDotenv });
for (const [name, value] of Object.entries(apiDotenv)) {
  if (name !== "NODE_ENV" && value !== undefined && process.env[name] === undefined) process.env[name] = value;
}
if (!process.env.FRONTDESKWISE_BENCHMARK_OPENAI_API_KEY?.trim() && process.env.OPENAI_API_KEY?.trim()) {
  process.env.FRONTDESKWISE_BENCHMARK_OPENAI_API_KEY = process.env.OPENAI_API_KEY;
}

const components: GateComponent[] = [
  { key: "api_tests", dimension: "tests", command: ["npm", "test", "--prefix", "apps/api"] },
  { key: "web_tests", dimension: "tests", command: ["npm", "run", "test", "--prefix", "apps/web"] },
  { key: "api_build", dimension: "builds", command: ["npm", "run", "build", "--prefix", "apps/api"] },
  { key: "web_build", dimension: "builds", command: ["npm", "run", "build"] },
  { key: "node_runtime_version", dimension: "builds", command: ["npm", "run", "runtime:certify", "--prefix", "apps/api"] },
  { key: "crawler_certification", dimension: "certifications", command: ["npm", "run", "crawler:certify", "--prefix", "apps/api"] },
  { key: "retrieval_certification", dimension: "certifications", command: ["npm", "run", "retrieval:certify", "--prefix", "apps/api"] },
  { key: "factual_generation_certification", dimension: "certifications", command: ["npm", "run", "factual-generation:certify", "--prefix", "apps/api"] },
  { key: "action_routing_certification", dimension: "certifications", command: ["npm", "run", "action-routing:certify", "--prefix", "apps/api"] },
  { key: "workflow_generation_certification", dimension: "certifications", command: ["npm", "run", "workflow-generation:certify", "--prefix", "apps/api"] },
  { key: "reference_certification", dimension: "certifications", command: ["npm", "run", "reference:certify", "--prefix", "apps/api"] },
  { key: "certification_pyramid", dimension: "certifications", command: ["npm", "run", "certification:pyramid", "--prefix", "apps/api"] },
  { key: "freshness_certification", dimension: "certifications", command: ["npm", "run", "freshness:certify", "--prefix", "apps/api"] },
  { key: "cross_site_benchmark", dimension: "certifications", command: ["npm", "run", "benchmark:cross-site", "--prefix", "apps/api"] },
  { key: "action_registry_certification", dimension: "certifications", command: ["npm", "run", "action-registry:certify", "--prefix", "apps/api"] },
  { key: "jackrabbit_certification", dimension: "certifications", command: ["npm", "run", "jackrabbit:certify", "--prefix", "apps/api"] },
  { key: "tenant_isolation_certification", dimension: "isolation", command: ["npm", "run", "tenant-isolation:certify", "--prefix", "apps/api"] },
  { key: "tenant_runtime_scan", dimension: "isolation", command: ["npm", "run", "tenant-runtime:certify", "--prefix", "apps/api"] },
  { key: "git_diff_check", dimension: "release_automation", command: ["git", "diff", "--check"] },
];

function tail(value: string, limit = 6000): string {
  return value.length > limit ? value.slice(-limit) : value;
}

function statusFor(exitCode: number | null, output: string): GateStatus {
  if (exitCode === 0) return "PASS";
  if (/SKIPPED_REQUIRED/.test(output)) return "SKIPPED_REQUIRED";
  return "FAIL";
}

function run(component: GateComponent): Promise<GateResult> {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const child = spawn(component.command[0], component.command.slice(1), {
      cwd: repoRoot,
      env: { ...process.env, ...(component.key === "api_tests" ? { NODE_ENV: "test" } : {}) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer | string) => { output += chunk.toString(); });
    child.stderr.on("data", (chunk: Buffer | string) => { output += chunk.toString(); });
    child.on("error", (error) => {
      output += `\n${error.name}: ${error.message}\n`;
      resolve({ ...component, status: "SKIPPED_REQUIRED", exitCode: null, durationMs: Date.now() - startedAt, outputTail: tail(output) });
    });
    child.on("close", (exitCode) => {
      resolve({ ...component, status: statusFor(exitCode, output), exitCode, durationMs: Date.now() - startedAt, outputTail: tail(output) });
    });
  });
}

function dimensionStatus(results: GateResult[], dimension: GateComponent["dimension"]): GateStatus {
  const statuses = results.filter((result) => result.dimension === dimension).map((result) => result.status);
  if (statuses.includes("FAIL")) return "FAIL";
  if (statuses.includes("SKIPPED_REQUIRED")) return "SKIPPED_REQUIRED";
  return "PASS";
}

async function main(): Promise<void> {
  const results: GateResult[] = [];
  for (const component of components) {
    const result = await run(component);
    results.push(result);
    console.log(JSON.stringify({ component: result.key, status: result.status, exitCode: result.exitCode, durationMs: result.durationMs }));
  }

  const dimensions = {
    tests: dimensionStatus(results, "tests"),
    builds: dimensionStatus(results, "builds"),
    certifications: dimensionStatus(results, "certifications"),
    isolation: dimensionStatus(results, "isolation"),
    release_automation: dimensionStatus(results, "release_automation"),
  };
  const status: GateStatus = Object.values(dimensions).includes("FAIL")
    ? "FAIL"
    : Object.values(dimensions).includes("SKIPPED_REQUIRED")
      ? "SKIPPED_REQUIRED"
      : "PASS";
  const report = {
    generatedAt: new Date().toISOString(),
    status,
    releaseReady: status === "PASS",
    dimensions,
    requiredDependencies: {
      benchmarkOpenAiKey: Boolean(process.env.FRONTDESKWISE_BENCHMARK_OPENAI_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim()),
      jackrabbitToken: Boolean(process.env.FRONTDESKWISE_JACKRABBIT_API_TOKEN),
      databaseUrl: Boolean(process.env.DATABASE_URL),
    },
    components: results,
  };
  const outputDirectory = join(repoRoot, "apps/api/benchmark-results");
  await mkdir(outputDirectory, { recursive: true });
  const outputPath = join(outputDirectory, `release-gate-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  await writeFile(outputPath, `${JSON.stringify({ ...report, outputPath }, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({ outputPath, status, releaseReady: report.releaseReady, dimensions, components: results.map((result) => ({ key: result.key, status: result.status })) }, null, 2));
  if (status !== "PASS") process.exitCode = 1;
}

void main();
