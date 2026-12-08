import assert from "node:assert/strict";
import test from "node:test";
import { semanticShadowOutcome, summarizeSemanticShadowByIntent, summarizeSemanticShadowOutcomes } from "../src/semantic-rollout-metrics.js";
import type { SemanticInterpretationRun } from "../src/semantic-interpretation.js";

function run(intent: SemanticInterpretationRun["interpretation"]["intent"], method: SemanticInterpretationRun["method"] = "deterministic_fast_path"): SemanticInterpretationRun {
  return {
    rawMessageRedacted: "test",
    interpretation: { intent, entities: {}, confidence: 0.95 },
    method,
    confidencePolicy: "high_confidence",
    usage: { model: null, inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0, latencyMs: 0 },
  };
}

test("semantic rollout metrics distinguish neutral and improvement outcomes", () => {
  assert.equal(semanticShadowOutcome(run("pricing_query"), { route: "GENERAL_QUESTION", conversationalIntent: "pricing" }), "neutral");
  assert.equal(semanticShadowOutcome(run("human_handoff"), { route: "GENERAL_QUESTION", conversationalIntent: "general" }), "improvement");
});

test("semantic rollout metrics keep model disagreements unresolved and protect platform routes", () => {
  assert.equal(semanticShadowOutcome(run("pricing_query", "model"), { route: "GENERAL_QUESTION", conversationalIntent: "general" }), "unresolved");
  assert.equal(semanticShadowOutcome(run("pricing_query"), { route: "HUMAN_HANDOFF", conversationalIntent: "general" }), "regression");
});

test("semantic override rate is calculated over comparable turns and reports unresolved separately", () => {
  const summary = summarizeSemanticShadowOutcomes(["improvement", "neutral", "regression", "unresolved"]);
  assert.equal(summary.total, 4);
  assert.equal(summary.comparable, 3);
  assert.equal(summary.overrideCount, 2);
  assert.equal(summary.semanticOverrideRate, 0.6667);
  assert.equal(summary.semanticOverrideRateAllObserved, 0.5);
  assert.equal(summary.unresolvedRate, 0.25);
});

test("semantic rollout metrics expose outcome and override rates per intent", () => {
  const breakdown = summarizeSemanticShadowByIntent({
    pricing_query: { improvement: 9, neutral: 1 },
    human_handoff: { neutral: 90, improvement: 10 },
  });
  assert.equal(breakdown.pricing_query.overrideCount, 9);
  assert.equal(breakdown.pricing_query.semanticOverrideRate, 0.9);
  assert.equal(breakdown.human_handoff.regression, 0);
  assert.equal(breakdown.human_handoff.semanticOverrideRate, 0.1);
});
