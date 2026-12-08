import type { SemanticInterpretation, SemanticInterpretationRun } from "./semantic-interpretation.js";

export type SemanticLegacyDecision = {
  route: string;
  conversationalIntent: string;
  actionIntent?: string;
  requestMode?: string;
  activeWorkflow?: boolean;
};

export type SemanticShadowOutcome = "improvement" | "neutral" | "regression" | "unresolved";

export type SemanticShadowMetricSummary = {
  total: number;
  improvement: number;
  neutral: number;
  regression: number;
  unresolved: number;
  comparable: number;
  overrideCount: number;
  semanticOverrideRate: number;
  semanticOverrideRateAllObserved: number;
  unresolvedRate: number;
};

export type SemanticIntentShadowSummary = SemanticShadowMetricSummary & {
  intent: string;
};

export function semanticRouteAgreement(
  interpretation: SemanticInterpretation,
  legacy: SemanticLegacyDecision,
): "agreement" | "disagreement" | "not_comparable" {
  const currentIntent = legacy.conversationalIntent;
  const agrees = interpretation.intent === "pricing_query" && currentIntent === "pricing"
    || interpretation.intent === "feature_query" && currentIntent === "services"
    || interpretation.intent === "integration_query" && ["calendar", "voice", "reminders"].includes(currentIntent)
    || interpretation.intent === "hours_query" && currentIntent === "hours"
    || interpretation.intent === "location_query" && currentIntent === "location"
    || interpretation.intent === "policy_query" && ["policy", "privacy", "permissions"].includes(currentIntent)
    || interpretation.intent === "support_request" && currentIntent === "support"
    || interpretation.intent === "human_handoff" && legacy.route === "HUMAN_HANDOFF"
    || interpretation.intent === "action_request" && legacy.route === "EXPLICIT_ACTION"
    || interpretation.intent === "workflow_answer" && legacy.route === "WORKFLOW_CONTINUATION"
    || interpretation.intent === "workflow_correction" && legacy.route === "WORKFLOW_CONTINUATION"
    || ["greeting", "acknowledgement"].includes(interpretation.intent) && legacy.route === "CONVERSATIONAL";
  if (interpretation.intent === "unknown") return "not_comparable";
  return agrees ? "agreement" : "disagreement";
}

function isRecognizedKnowledgeIntent(intent: SemanticInterpretation["intent"]): boolean {
  return [
    "pricing_query",
    "feature_query",
    "integration_query",
    "availability_query",
    "hours_query",
    "location_query",
    "policy_query",
    "support_request",
  ].includes(intent);
}

/**
 * Categorize a shadow disagreement conservatively. Only deterministic,
 * high-confidence differences are labeled improvement/regression; model-only
 * disagreements remain unresolved until they have a human-labelled sample.
 */
export function semanticShadowOutcome(
  run: SemanticInterpretationRun,
  legacy: SemanticLegacyDecision,
): SemanticShadowOutcome {
  const interpretation = run.interpretation;
  if (run.confidencePolicy === "fallback" || interpretation.intent === "unknown" || interpretation.confidence < 0.85) return "unresolved";
  const agreement = semanticRouteAgreement(interpretation, legacy);
  if (agreement === "agreement") return "neutral";
  if (agreement === "not_comparable" || run.method !== "deterministic_fast_path") return "unresolved";

  // These routes encode platform precedence. A semantic suggestion cannot
  // displace them; disagreement is a regression signal for the interpreter.
  if (["HUMAN_HANDOFF", "PROVIDER_RESULT", "CONVERSATIONAL"].includes(legacy.route)) return "regression";
  if (legacy.activeWorkflow && interpretation.intent.startsWith("workflow_") && legacy.route !== "WORKFLOW_CONTINUATION") return "improvement";
  if (interpretation.intent === "human_handoff" && legacy.route !== "HUMAN_HANDOFF") return "improvement";
  if (["greeting", "acknowledgement"].includes(interpretation.intent) && legacy.route !== "CONVERSATIONAL") return "improvement";
  if (interpretation.intent === "action_request" && legacy.route !== "EXPLICIT_ACTION") return "improvement";
  if (isRecognizedKnowledgeIntent(interpretation.intent)
    && (legacy.route === "GENERAL_QUESTION" || ["general", "unsupported"].includes(legacy.conversationalIntent))) return "improvement";

  return "unresolved";
}

function rate(value: number, total: number): number {
  return total > 0 ? Number((value / total).toFixed(4)) : 0;
}

export function summarizeSemanticShadowOutcomes(outcomes: SemanticShadowOutcome[]): SemanticShadowMetricSummary {
  const counts: Record<SemanticShadowOutcome, number> = { improvement: 0, neutral: 0, regression: 0, unresolved: 0 };
  for (const outcome of outcomes) counts[outcome] += 1;
  return summarizeSemanticShadowCounts(counts);
}

export function summarizeSemanticShadowCounts(
  counts: Partial<Record<SemanticShadowOutcome, number>>,
): SemanticShadowMetricSummary {
  const improvement = Math.max(0, Math.floor(counts.improvement ?? 0));
  const neutral = Math.max(0, Math.floor(counts.neutral ?? 0));
  const regression = Math.max(0, Math.floor(counts.regression ?? 0));
  const unresolved = Math.max(0, Math.floor(counts.unresolved ?? 0));
  const total = improvement + neutral + regression + unresolved;
  const comparable = improvement + neutral + regression;
  const overrideCount = improvement + regression;
  return {
    total,
    improvement,
    neutral,
    regression,
    unresolved,
    comparable,
    overrideCount,
    semanticOverrideRate: rate(overrideCount, comparable),
    semanticOverrideRateAllObserved: rate(overrideCount, total),
    unresolvedRate: rate(unresolved, total),
  };
}

export function summarizeSemanticShadowByIntent(
  countsByIntent: Record<string, Partial<Record<SemanticShadowOutcome, number>>>,
): Record<string, SemanticIntentShadowSummary> {
  return Object.fromEntries(Object.entries(countsByIntent).sort(([left], [right]) => left.localeCompare(right)).map(([intent, counts]) => [
    intent,
    { intent, ...summarizeSemanticShadowCounts(counts) },
  ]));
}
