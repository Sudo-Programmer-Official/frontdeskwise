type NodeVersion = { major: number; minor: number; patch: number };

const required: NodeVersion = { major: 20, minor: 19, patch: 5 };

function parseVersion(value: string): NodeVersion {
  const [major = "0", minor = "0", patch = "0"] = value.replace(/^v/, "").split(".");
  return { major: Number(major), minor: Number(minor), patch: Number(patch) };
}

function compare(left: NodeVersion, right: NodeVersion): number {
  return left.major - right.major || left.minor - right.minor || left.patch - right.patch;
}

const actual = parseVersion(process.versions.node);
const status = compare(actual, required) >= 0 ? "PASS" : "FAIL";
const report = {
  component: "node-runtime-version",
  status,
  required: `>=${required.major}.${required.minor}.${required.patch}`,
  actual: `${actual.major}.${actual.minor}.${actual.patch}`,
};
console.log(JSON.stringify(report, null, 2));
if (status !== "PASS") process.exitCode = 1;
