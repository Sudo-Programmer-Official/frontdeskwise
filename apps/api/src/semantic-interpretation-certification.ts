import { classifyQuestionIntent, type RetrievalIntent } from "./retrieval.js";
import { deterministicSemanticInterpretation, type SemanticIntent } from "./semantic-interpretation.js";

export type SemanticCertificationCase = {
  id: string;
  category: "pricing" | "handoff" | "workflow" | "features" | "actions" | "corrections";
  message: string;
  expected: SemanticIntent | "model_required";
  workflow?: { activeWorkflow: boolean; pendingField?: string; allowedValues?: string[] };
};

/** Business-neutral paraphrase corpus used for shadow comparisons. */
export const SEMANTIC_INTERPRETATION_FIXTURE: SemanticCertificationCase[] = [
  { id: "pricing-01", category: "pricing", message: "what's the pricing", expected: "pricing_query" },
  { id: "pricing-02", category: "pricing", message: "how much is it", expected: "pricing_query" },
  { id: "pricing-03", category: "pricing", message: "what do you charge per hour", expected: "pricing_query" },
  { id: "pricing-04", category: "pricing", message: "what's the damage", expected: "model_required" },
  { id: "pricing-05", category: "pricing", message: "what's Standard cost", expected: "pricing_query" },
  { id: "pricing-06", category: "pricing", message: "is it free", expected: "model_required" },
  { id: "pricing-07", category: "pricing", message: "enterprise price", expected: "pricing_query" },
  { id: "handoff-01", category: "handoff", message: "talk to someone", expected: "human_handoff" },
  { id: "handoff-02", category: "handoff", message: "real person please", expected: "human_handoff" },
  { id: "handoff-03", category: "handoff", message: "can somebody call me", expected: "human_handoff" },
  { id: "handoff-04", category: "handoff", message: "connect me with staff", expected: "human_handoff" },
  { id: "workflow-01", category: "workflow", message: "Beginner", expected: "workflow_answer", workflow: { activeWorkflow: true, pendingField: "ability", allowedValues: ["Beginner", "Advanced"] } },
  { id: "workflow-02", category: "workflow", message: "He can float and swim a bit with help", expected: "model_required", workflow: { activeWorkflow: true, pendingField: "ability", allowedValues: ["Beginner", "Can swim with help", "Can swim independently"] } },
  { id: "features-01", category: "features", message: "what does it do", expected: "feature_query" },
  { id: "features-02", category: "features", message: "can it analyze my screen", expected: "feature_query" },
  { id: "features-03", category: "features", message: "does it support resumes", expected: "feature_query" },
  { id: "actions-01", category: "actions", message: "sign me up", expected: "action_request" },
  { id: "actions-02", category: "actions", message: "try it", expected: "action_request" },
  { id: "actions-03", category: "actions", message: "book it", expected: "action_request" },
  { id: "actions-04", category: "actions", message: "join the waitlist", expected: "action_request" },
  { id: "correction-01", category: "corrections", message: "actually I meant Beginner", expected: "workflow_correction", workflow: { activeWorkflow: true, pendingField: "ability", allowedValues: ["Beginner", "Advanced"] } },
];

function canonicalLegacyIntent(intent: RetrievalIntent): SemanticIntent | "unknown" {
  if (intent === "pricing") return "pricing_query";
  if (intent === "services") return "feature_query";
  if (intent === "support") return "support_request";
  if (intent === "hours") return "hours_query";
  if (intent === "location") return "location_query";
  if (["policy", "privacy", "permissions"].includes(intent)) return "policy_query";
  return "unknown";
}

export type SemanticCertificationOutcome = "same_decision" | "improved_decision" | "ambiguous" | "regression";

export type SemanticCertificationResult = SemanticCertificationCase & {
  legacyIntent: RetrievalIntent;
  legacyCanonicalIntent: SemanticIntent | "unknown";
  semanticIntent: SemanticIntent | "model_required";
  outcome: SemanticCertificationOutcome;
};

export function compareSemanticInterpretationFixture(
  fixture: SemanticCertificationCase[] = SEMANTIC_INTERPRETATION_FIXTURE,
): { results: SemanticCertificationResult[]; summary: Record<SemanticCertificationOutcome, number> } {
  const results = fixture.map((item) => {
    const legacyIntent = classifyQuestionIntent(item.message);
    const legacyCanonicalIntent = canonicalLegacyIntent(legacyIntent);
    const semanticIntent: SemanticIntent | "model_required" = deterministicSemanticInterpretation(item.message, item.workflow)?.intent ?? "model_required";
    const outcome: SemanticCertificationOutcome = item.expected === "model_required"
      ? semanticIntent === "model_required" ? "ambiguous" : "regression"
      : semanticIntent !== item.expected
        ? "regression"
        : legacyCanonicalIntent === item.expected ? "same_decision" : "improved_decision";
    return { ...item, legacyIntent, legacyCanonicalIntent, semanticIntent, outcome };
  });
  const summary: Record<SemanticCertificationOutcome, number> = {
    same_decision: results.filter((item) => item.outcome === "same_decision").length,
    improved_decision: results.filter((item) => item.outcome === "improved_decision").length,
    ambiguous: results.filter((item) => item.outcome === "ambiguous").length,
    regression: results.filter((item) => item.outcome === "regression").length,
  };
  return { results, summary };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const report = compareSemanticInterpretationFixture();
  console.log(JSON.stringify(report, null, 2));
  if (report.summary.regression > 0) process.exitCode = 1;
}
