import assert from "node:assert/strict";
import test from "node:test";
import { compareSemanticInterpretationFixture } from "../src/semantic-interpretation-certification.js";

test("semantic paraphrase certification has no deterministic regressions", () => {
  const report = compareSemanticInterpretationFixture();
  assert.equal(report.summary.regression, 0, JSON.stringify(report.results.filter((item) => item.outcome === "regression"), null, 2));
  assert.ok(report.summary.improved_decision >= 1);
  assert.ok(report.summary.ambiguous >= 1);
});
