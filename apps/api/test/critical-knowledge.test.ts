import assert from "node:assert/strict";
import test from "node:test";
import { criticalKnowledgeForBusiness } from "../src/critical-knowledge.ts";
import { defaultActionFlows } from "../src/action-flows.ts";
import { knowledgeReadinessSnapshot } from "../src/onboarding-validation.ts";
import type { BusinessFact } from "../src/business-knowledge.ts";

function fact(overrides: Partial<BusinessFact>): BusinessFact {
  return {
    id: "fact-1",
    businessId: "huddle-mate",
    kind: "pricing",
    subject: "HuddleMate",
    predicate: "pricing",
    value: "$65/month",
    valueText: "$65/month",
    sourceType: "website",
    authority: "website",
    sourceId: "source-1",
    sourceUrl: "https://huddlemate.example/pricing",
    sourceLabel: "Pricing",
    sourceHash: null,
    extractedAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString(),
    verificationStatus: "NEEDS_REVIEW",
    confidence: 0.9,
    freshnessPolicy: "daily",
    observedAt: new Date().toISOString(),
    expiresAt: null,
    active: true,
    version: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

test("software readiness distinguishes detected pricing from verified pricing", () => {
  const actions = defaultActionFlows("HuddleMate", "AI workspace for teams", (key) => key);
  const detected = criticalKnowledgeForBusiness({
    businessName: "HuddleMate",
    businessType: "software",
    content: "HuddleMate is an AI workspace for teams. Plans start at $65/month. Try HuddleMate Free.",
    facts: [fact({})],
    actions,
  });
  assert.equal(detected.applicable, true);
  assert.equal(detected.checks.find((check) => check.key === "pricing")?.status, "detected_unverified");
  assert.match(detected.checks.find((check) => check.key === "pricing")?.detail ?? "", /could not be verified/i);
  assert.equal(detected.needsAttention, true);

  const verified = criticalKnowledgeForBusiness({
    businessName: "HuddleMate",
    businessType: "software",
    content: "HuddleMate is an AI workspace for teams. Try HuddleMate Free.",
    facts: [fact({ verificationStatus: "VERIFIED", sourceType: "owner_structured", authority: "owner_verified" })],
    actions: actions.map((action) => ({ ...action, enabled: true, lifecycleStatus: "active" as const, origin: "configured" as const, destination: { url: "https://huddlemate.example/start" }, completion: { ...action.completion, linkUrl: "https://huddlemate.example/start" } })),
  });
  assert.equal(verified.checks.find((check) => check.key === "pricing")?.status, "verified");
});

test("crawl success does not imply critical software knowledge readiness", () => {
  const critical = criticalKnowledgeForBusiness({
    businessName: "HuddleMate",
    businessType: "software",
    content: "HuddleMate is an AI workspace. Plans start at $65/month.",
    facts: [fact({})],
    actions: [],
  });
  const readiness = knowledgeReadinessSnapshot({
    sourceCount: 1,
    chunkCount: 10,
    meaningfulChunkCount: 10,
    semanticHealthy: true,
    gapCount: 0,
    pendingSourceCount: 0,
    failedSourceCount: 0,
    contentQualityIssue: false,
    criticalKnowledge: critical,
    onboarding: { status: "valid", knowledgeReady: true, readinessScore: 100 },
  });
  assert.equal(readiness.indexed, true);
  assert.equal(readiness.onboardingNeedsAttention, true);
  assert.equal(readiness.status, "review_recommended");
});

test("non-software businesses do not get SaaS critical-fact blockers", () => {
  const summary = criticalKnowledgeForBusiness({
    businessName: "Cool Air HVAC",
    businessType: "hvac",
    content: "Heating and cooling repair, estimates, and emergency service.",
    facts: [],
    actions: [],
  });
  assert.equal(summary.applicable, false);
  assert.equal(summary.needsAttention, false);
});
