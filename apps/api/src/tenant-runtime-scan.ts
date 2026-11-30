import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";

export const REFERENCE_TENANT_MARKERS = [
  "british swim school",
  "british-swim-school",
  "salonflow",
  "daycarespots",
  "huddlemate",
  "munchkin town",
  "munchkin-town",
  "bay breeze",
  "bay-breeze",
  "plancraftai",
  "tampa bay family dental",
  "dental walk-in",
] as const;

type RuntimeScanViolation = {
  file: string;
  marker: string;
};

async function sourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await sourceFiles(path));
    else if (/\.(?:ts|tsx|js|mjs)$/.test(entry.name)) files.push(path);
  }
  return files;
}

export async function scanTenantSpecificRuntime(root = join(process.cwd(), "src")): Promise<RuntimeScanViolation[]> {
  const violations: RuntimeScanViolation[] = [];
  for (const file of await sourceFiles(root)) {
    const name = file.split("/").at(-1) ?? "";
    if (/-certification\.(?:ts|tsx|js|mjs)$/.test(name) || /-certify\.(?:ts|tsx|js|mjs)$/.test(name) || name === "tenant-runtime-scan.ts" || name === "cross-site-benchmark.ts") continue;
    const source = (await readFile(file, "utf8")).toLowerCase();
    for (const marker of REFERENCE_TENANT_MARKERS) {
      if (source.includes(marker)) violations.push({ file: relative(process.cwd(), file), marker });
    }
  }
  return violations;
}

if (process.argv[1]?.endsWith("tenant-runtime-scan.ts")) {
  const violations = await scanTenantSpecificRuntime();
  const report = {
    status: violations.length ? "FAIL" : "PASS",
    component: "tenant-specific-runtime-scan",
    violations,
  };
  console.log(JSON.stringify(report, null, 2));
  if (violations.length) process.exitCode = 1;
}
