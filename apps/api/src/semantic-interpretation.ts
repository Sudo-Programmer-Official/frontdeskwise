import { classifyConversationalIntent, isAcknowledgement } from "./conversation-state.js";
import { isExplicitHumanRequest } from "./handoff-policy.js";
import { llmConfigured, modelForCapability } from "./model-routing.js";
import { classifyQuestionIntent, type RetrievalIntent } from "./retrieval.js";

export const SEMANTIC_INTERPRETATION_SHADOW_FLAG = "semantic_interpretation.shadow";

export const SEMANTIC_INTENTS = [
  "pricing_query",
  "feature_query",
  "integration_query",
  "availability_query",
  "hours_query",
  "location_query",
  "policy_query",
  "support_request",
  "human_handoff",
  "workflow_answer",
  "workflow_correction",
  "action_request",
  "acknowledgement",
  "greeting",
  "unknown",
] as const;

export type SemanticIntent = (typeof SEMANTIC_INTENTS)[number];
export type BillingUnit = "minute" | "hour" | "day" | "month" | "year";
export type SemanticRequestMode = "informational" | "transactional";

export type SemanticActionInterpretation = {
  mode: SemanticRequestMode;
  intent: string;
  reason?: string;
};

export type SemanticEntities = {
  plan?: string;
  billingUnit?: BillingUnit;
  product?: string;
  service?: string;
  location?: string;
  date?: string;
  time?: string;
  person?: string;
  workflowField?: string;
  value?: string;
  [key: string]: unknown;
};

export type SemanticInterpretation = {
  intent: SemanticIntent;
  subIntent?: string;
  entities: SemanticEntities;
  confidence: number;
  action?: SemanticActionInterpretation;
  evidence?: {
    matchedTerms?: string[];
    workflowContextUsed?: boolean;
    priorTurnUsed?: boolean;
  };
};

export type SemanticWorkflowContext = {
  activeWorkflow: boolean;
  pendingField?: string | null;
  allowedValues?: string[];
};

export type SemanticPriorTurn = {
  role: "user" | "assistant";
  content: string;
};

export type SemanticInterpretationMethod = "deterministic_fast_path" | "model" | "fallback";
export type SemanticConfidencePolicy = "high_confidence" | "combine_with_deterministic" | "fallback";

export type SemanticInterpretationRun = {
  rawMessageRedacted: string;
  interpretation: SemanticInterpretation;
  candidate?: SemanticInterpretation;
  method: SemanticInterpretationMethod;
  confidencePolicy: SemanticConfidencePolicy;
  fallbackReason?: string;
  usage: {
    model: string | null;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number | null;
    latencyMs: number;
  };
};

type ChatCompletionResponse = {
  choices?: Array<{ message?: { content?: string } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
};

const emptyEntities = (): SemanticEntities => ({});

function normalized(value: string): string {
  return value.trim().toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, " ");
}

export function redactSemanticText(value: string): string {
  return value
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]")
    .replace(/(?:\+?\d[\d\s().-]{7,}\d)/g, "[redacted-phone]")
    .replace(/\b(?:sk|pk|api|token|secret)[_-]?[a-z0-9-]{12,}\b/gi, "[redacted-token]")
    .trim()
    .slice(0, 240);
}

function confidencePolicy(confidence: number): SemanticConfidencePolicy {
  if (confidence >= 0.85) return "high_confidence";
  if (confidence >= 0.6) return "combine_with_deterministic";
  return "fallback";
}

function clampConfidence(value: unknown, fallback = 0): number {
  const confidence = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(confidence)) return fallback;
  return Math.max(0, Math.min(1, confidence));
}

function billingUnitFromMessage(message: string): BillingUnit | undefined {
  const value = normalized(message);
  if (/\b(?:per|each)\s+(?:min|minute)|\bminutely\b/.test(value)) return "minute";
  if (/\b(?:per|each)\s+(?:hr|hour)|\bhourly\b/.test(value)) return "hour";
  if (/\b(?:per|each)\s+day|\bdaily\b/.test(value)) return "day";
  if (/\b(?:per|each)\s+(?:mo|month)|\bmonthly\b/.test(value)) return "month";
  if (/\b(?:per|each)\s+(?:yr|year)|\b(?:yearly|annual)\b/.test(value)) return "year";
  return undefined;
}

function planFromMessage(message: string): string | undefined {
  const value = normalized(message);
  const named = /\b(?:plan|tier|package|option)\s+(?:called|named)?\s*['"]?([a-z][a-z0-9_-]{1,32})/i.exec(value)?.[1];
  if (named && !/^(?:price|cost|plan|tier|package|option)$/i.test(named)) return named;
  const known = /\b(standard|enterprise|free|starter|basic|pro|premium|growth|core|complete|team|business)\b/i.exec(value)?.[1];
  return known;
}

function pricingEntities(message: string): SemanticEntities {
  const entities = emptyEntities();
  const plan = planFromMessage(message);
  const billingUnit = billingUnitFromMessage(message);
  if (plan) entities.plan = plan.toLowerCase();
  if (billingUnit) entities.billingUnit = billingUnit;
  return entities;
}

/**
 * Shared visitor-language interpretation for action routing. Action execution
 * still belongs to the action registry/workflow engine; this helper only
 * converts human wording into the legacy action-intent vocabulary that those
 * deterministic systems already consume.
 */
export function deterministicVisitorRequest(message: string): SemanticActionInterpretation & { confidence: number; reason: string } {
  const value = normalized(message).replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  const informational = /^(how|what|when|where|why|does|is|are|can i|could i|tell me|explain)\b/.test(value)
    || /\bhow does\b|\bwhat happens\b|\bwhat is the process\b/.test(value);
  const explicitRequest = /^(i want|i d like|id like|i need|please|help me|find|sign|enroll|register|book|schedule|request|get|try|see|view|watch|explore|open|call|connect me|send me|take me|let s|lets|join)\b/.test(value)
    || /\b(sign my child up|sign me up|book an appointment|schedule service|request a demo|book a demo|try the demo|see the demo|open the demo|join the waitlist|call now|call emergency)\b/.test(value)
    || /^(?:can|could)\s+(?:someone|you|a team|the team)\b.*\b(?:demo|walk me through|talk to)\b/.test(value);
  const pricingKnowledge = /\b(pricing|price|prices|cost|costs|how much|charge|charges|charged|rate|rates|fee|fees)\b/.test(value)
    && !/\b(request|requesting|get|getting|quote|estimate|book|schedule|appointment)\b/.test(value);
  let intent = "general";
  if (/\b(choose|choosing|recommend|right|best)\b.{0,32}\bplans?\b|\bplans?\b.{0,32}\b(choose|recommend|right|best)\b|\bsolo\b|\bteam\b.{0,24}\bplans?\b/.test(value)) intent = "plan_selection";
  else if (/demo/.test(value)) intent = "demo";
  else if (/sign my child up|sign me up|enroll|registration|new student|current student|swim(?:ming)?\s+lessons?|lessons?\s+for\s+(?:my|a)\s+(?:child|kid|student)/.test(value)) intent = "enrollment";
  else if (/find.*(?:daycare|childcare)|(?:daycare|childcare).*(?:find|search)|search.*(?:daycare|childcare)/.test(value)) intent = "daycare_search";
  else if (/claim|list my daycare|add my daycare|own a daycare/.test(value)) intent = "provider_onboarding";
  else if (/tour|visit the (daycare|school)/.test(value)) intent = "tour";
  else if (/book|appointment|schedule|reserve|birthday|open play/.test(value)) intent = "booking";
  else if (/quote|estimate|how much|cost|pricing|charge|rate|fee/.test(value)) intent = "quote";
  else if (/consult|specialist/.test(value)) intent = "consultation";
  else if (/waitlist|waiting list/.test(value)) intent = "waitlist";
  else if (/emergency|urgent/.test(value)) intent = "emergency";
  else if (/contact|reach|talk to someone|call me|call now/.test(value)) intent = "lead";
  if (pricingKnowledge) return { mode: "informational", intent: "quote", confidence: 0.93, reason: "pricing_information_request" };
  if (explicitRequest && !informational) return { mode: "transactional", intent, confidence: 0.94, reason: "explicit_action_request" };
  return { mode: "informational", intent, confidence: informational ? 0.93 : 0.72, reason: informational ? "explanatory_question" : "no_explicit_action_request" };
}

function matchedTerms(message: string, terms: string[]): string[] {
  const value = normalized(message);
  return terms.filter((term) => value.includes(term));
}

function result(
  intent: SemanticIntent,
  confidence: number,
  entities: SemanticEntities = {},
  evidence: SemanticInterpretation["evidence"] = {},
  subIntent?: string,
  action?: SemanticActionInterpretation,
): SemanticInterpretation {
  return {
    intent,
    ...(subIntent ? { subIntent } : {}),
    entities,
    confidence,
    ...(action ? { action } : {}),
    ...(Object.keys(evidence).length ? { evidence } : {}),
  };
}

function workflowExactValue(message: string, workflow?: SemanticWorkflowContext): string | null {
  if (!workflow?.activeWorkflow || !workflow.pendingField || !workflow.allowedValues?.length) return null;
  const value = normalized(message);
  return workflow.allowedValues.find((candidate) => normalized(candidate) === value) ?? null;
}

function workflowCorrection(message: string): boolean {
  return /^(?:actually|rather|instead|correction|to clarify|on second thought)\b/i.test(message.trim())
    && !/[?]$/.test(message.trim());
}

function deterministicActionRequest(message: string): boolean {
  return /\b(?:sign\s+me\s+up|register\s+me|enroll\s+me|book\s+(?:it|this|an?|a)?|schedule\s+(?:it|this|an?|a)?|join\s+(?:the\s+)?waitlist|try\s+(?:it|this|the\s+demo|the\s+trial)|start\s+(?:the\s+)?(?:demo|trial)|request\s+(?:a\s+)?demo|go\s+ahead)\b/i.test(message);
}

function mapRetrievalIntent(message: string, retrievalIntent: RetrievalIntent): SemanticInterpretation | null {
  const evidence = { matchedTerms: [], priorTurnUsed: false };
  if (retrievalIntent === "pricing") {
    return result("pricing_query", 0.94, pricingEntities(message), {
      ...evidence,
      matchedTerms: matchedTerms(message, ["price", "pricing", "cost", "charge", "rate", "fee", "plan", "per hour", "per minute", "free"]),
    }, "plan_price");
  }
  if (retrievalIntent === "services") return result("feature_query", 0.9, {}, { ...evidence, matchedTerms: matchedTerms(message, ["feature", "capability", "service", "what does it do"]) });
  if (retrievalIntent === "calendar" || retrievalIntent === "voice" || retrievalIntent === "reminders") {
    return result("integration_query", 0.88, {}, { ...evidence, matchedTerms: matchedTerms(message, ["integrate", "connect", "calendar", "voice", "reminder", "sync"]) });
  }
  if (retrievalIntent === "hours") return result("hours_query", 0.94, {}, { ...evidence, matchedTerms: matchedTerms(message, ["hours", "open", "closing", "available"]) });
  if (retrievalIntent === "location") return result("location_query", 0.94, {}, { ...evidence, matchedTerms: matchedTerms(message, ["where", "location", "address", "located"]) });
  if (retrievalIntent === "policy" || retrievalIntent === "privacy" || retrievalIntent === "permissions") return result("policy_query", 0.92, {}, { ...evidence, matchedTerms: matchedTerms(message, ["policy", "privacy", "cancel", "refund", "permission", "security"]) });
  if (retrievalIntent === "support") return result("support_request", 0.9, {}, { ...evidence, matchedTerms: matchedTerms(message, ["support", "help", "issue", "problem"]) });
  return null;
}

/**
 * Fast, side-effect-free interpretation for obvious turns. This is a
 * migration bridge: existing deterministic routing remains authoritative.
 */
export function deterministicSemanticInterpretation(
  message: string,
  workflow?: SemanticWorkflowContext,
): SemanticInterpretation | null {
  const value = message.trim();
  const actionClassification = deterministicVisitorRequest(value);
  const action: SemanticActionInterpretation = {
    mode: actionClassification.mode,
    intent: actionClassification.intent,
    ...(actionClassification.reason ? { reason: actionClassification.reason } : {}),
  };
  const finish = (interpretation: SemanticInterpretation): SemanticInterpretation => ({ ...interpretation, action });
  if (!value) return finish(result("unknown", 1));
  const conversational = classifyConversationalIntent(value);
  if (conversational === "GREETING") return finish(result("greeting", 1));
  if (conversational === "ACKNOWLEDGEMENT" || isAcknowledgement(value)) return finish(result("acknowledgement", 1));
  if (isExplicitHumanRequest(value)) return finish(result("human_handoff", 0.99, { person: "human" }, { matchedTerms: ["human"] }));
  if (workflowCorrection(value) && workflow?.activeWorkflow) {
    return finish(result("workflow_correction", 0.98, { workflowField: workflow.pendingField ?? undefined }, { workflowContextUsed: true }));
  }
  const exactWorkflowValue = workflowExactValue(value, workflow);
  if (exactWorkflowValue) {
    return finish(result("workflow_answer", 0.99, {
      workflowField: workflow?.pendingField ?? undefined,
      value: exactWorkflowValue,
    }, { workflowContextUsed: true }));
  }
  if (/^(?:stop|cancel|reset|never mind|nevermind|forget it)\s*[.!?]*$/i.test(value)) {
    return finish(result("policy_query", 0.99, {}, { matchedTerms: ["stop"] }, "stop_or_reset"));
  }
  if (deterministicActionRequest(value)) return finish(result("action_request", 0.96));

  // A free-form answer to an active workflow field must not be reclassified
  // from words such as "help" or "support". Let the semantic model inspect
  // the bounded workflow context; the existing workflow engine remains the
  // only component that can validate or commit it.
  if (workflow?.activeWorkflow && !/[?]$/.test(value) && !/^(?:how|what(?:'s|s)?|when|where|why|who|is|are|can|could|does|do|tell me|explain)\b/i.test(value)) {
    return null;
  }

  if (/\b(?:availability|available slots?|open slots?|openings?|waitlist)\b/i.test(value)) {
    return finish(result("availability_query", 0.9, {}, { matchedTerms: ["availability"] }));
  }

  if (/^(?:what does|what can)\b[\s\S]*\bdo\b|\b(?:features?|capabilities?)\b/i.test(value)) {
    return finish(result("feature_query", 0.92, {}, { matchedTerms: matchedTerms(value, ["what does", "what can", "feature", "capability"]) }));
  }
  if (/^(?:does|can|is|will)\b[\s\S]*\b(?:support|handle|analy[sz]e|include|offer)\b/i.test(value)
    && !/\b(?:support|technical)\s+(?:issue|problem|help)\b/i.test(value)) {
    return finish(result("feature_query", 0.88, {}, { matchedTerms: matchedTerms(value, ["support", "handle", "analyze", "include", "offer"]) }));
  }

  const retrievalIntent = classifyQuestionIntent(value);
  const mapped = mapRetrievalIntent(value, retrievalIntent);
  return mapped ? finish(mapped) : null;
}

function canonicalIntent(value: unknown): SemanticIntent | null {
  if (typeof value !== "string") return null;
  const normalizedValue = value.trim().toLowerCase().replace(/[- ]/g, "_");
  const aliases: Record<string, SemanticIntent> = {
    pricing: "pricing_query",
    price: "pricing_query",
    feature: "feature_query",
    features: "feature_query",
    integration: "integration_query",
    availability: "availability_query",
    hours: "hours_query",
    location: "location_query",
    policy: "policy_query",
    support: "support_request",
    handoff: "human_handoff",
    human: "human_handoff",
    workflow: "workflow_answer",
    correction: "workflow_correction",
    action: "action_request",
    greeting: "greeting",
    acknowledgement: "acknowledgement",
    unknown: "unknown",
  };
  return (SEMANTIC_INTENTS as readonly string[]).includes(normalizedValue)
    ? normalizedValue as SemanticIntent
    : aliases[normalizedValue] ?? null;
}

function normalizeEntities(value: unknown): SemanticEntities {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const source = value as Record<string, unknown>;
  const entities: SemanticEntities = {};
  for (const key of ["plan", "product", "service", "location", "date", "time", "person", "workflowField", "value"]) {
    if (typeof source[key] === "string" && source[key].trim()) entities[key] = source[key].trim().slice(0, 120);
  }
  const billingUnit = source.billingUnit;
  if (["minute", "hour", "day", "month", "year"].includes(String(billingUnit))) entities.billingUnit = billingUnit as BillingUnit;
  return entities;
}

export function normalizeSemanticInterpretation(
  value: unknown,
  options: { workflowActive?: boolean; priorTurnUsed?: boolean } = {},
): SemanticInterpretation | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const intent = canonicalIntent(source.intent);
  if (!intent) return null;
  if (!options.workflowActive && (intent === "workflow_answer" || intent === "workflow_correction")) return null;
  const confidence = clampConfidence(source.confidence, -1);
  if (confidence < 0) return null;
  const evidenceSource = source.evidence && typeof source.evidence === "object" && !Array.isArray(source.evidence)
    ? source.evidence as Record<string, unknown>
    : {};
  const matchedTerms = Array.isArray(evidenceSource.matchedTerms)
    ? evidenceSource.matchedTerms.filter((term): term is string => typeof term === "string").slice(0, 12)
    : undefined;
  const actionSource = source.action && typeof source.action === "object" && !Array.isArray(source.action)
    ? source.action as Record<string, unknown>
    : null;
  const actionMode = actionSource?.mode === "informational" || actionSource?.mode === "transactional" ? actionSource.mode : undefined;
  const actionIntent = typeof actionSource?.intent === "string" && actionSource.intent.trim() ? actionSource.intent.trim().slice(0, 80) : undefined;
  return {
    intent,
    ...(typeof source.subIntent === "string" && source.subIntent.trim() ? { subIntent: source.subIntent.trim().slice(0, 80) } : {}),
    entities: normalizeEntities(source.entities),
    confidence,
    ...(actionMode && actionIntent
      ? {
          action: {
            mode: actionMode,
            intent: actionIntent,
            ...(typeof actionSource?.reason === "string" && actionSource.reason.trim() ? { reason: actionSource.reason.trim().slice(0, 80) } : {}),
          },
        }
      : {}),
    evidence: {
      ...(matchedTerms?.length ? { matchedTerms } : {}),
      ...(options.workflowActive ? { workflowContextUsed: Boolean(evidenceSource.workflowContextUsed) || intent.startsWith("workflow_") } : {}),
      ...(options.priorTurnUsed ? { priorTurnUsed: Boolean(evidenceSource.priorTurnUsed) || true } : {}),
    },
  };
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    const objectStart = value.indexOf("{");
    const objectEnd = value.lastIndexOf("}");
    if (objectStart < 0 || objectEnd <= objectStart) return null;
    try {
      return JSON.parse(value.slice(objectStart, objectEnd + 1));
    } catch {
      return null;
    }
  }
}

function semanticCostUsd(inputTokens: number, outputTokens: number): number | null {
  const inputRate = Number(process.env.FRONTDESKWISE_MODEL_FAST_INPUT_COST_PER_MILLION_USD ?? process.env.FRONTDESKWISE_LLM_TIER1_INPUT_COST_PER_MILLION_USD);
  const outputRate = Number(process.env.FRONTDESKWISE_MODEL_FAST_OUTPUT_COST_PER_MILLION_USD ?? process.env.FRONTDESKWISE_LLM_TIER1_OUTPUT_COST_PER_MILLION_USD);
  if (!Number.isFinite(inputRate) || !Number.isFinite(outputRate) || inputRate < 0 || outputRate < 0) return null;
  return Number(((inputTokens / 1_000_000) * inputRate + (outputTokens / 1_000_000) * outputRate).toFixed(8));
}

function modelPrompt(workflow: SemanticWorkflowContext | undefined, priorTurns: SemanticPriorTurn[]): string {
  const workflowText = workflow?.activeWorkflow
    ? JSON.stringify({
        activeWorkflow: true,
        pendingField: workflow.pendingField ?? null,
        allowedValues: (workflow.allowedValues ?? []).slice(0, 20),
      })
    : "{\"activeWorkflow\":false}";
  const turns = priorTurns.slice(-4).map((turn) => ({ role: turn.role, content: redactSemanticText(turn.content) }));
  return `Interpret the visitor message only. Do not answer it, retrieve facts, execute an action, change workflow state, or claim verification. Return one JSON object with exactly this shape: {"intent":"...","subIntent":"...","entities":{},"action":{"mode":"informational|transactional","intent":"general"},"confidence":0.0,"evidence":{"matchedTerms":[],"workflowContextUsed":false,"priorTurnUsed":false}}. Allowed intents: ${SEMANTIC_INTENTS.join(", ")}. Use pricing_query for any price/cost/charge/rate/plan/payment amount question, including indirect wording. Use human_handoff for an explicit request to speak with a person. Use workflow_answer only when the active workflow context supports it. Use unknown when uncertain. The action object is classification only; never execute it. Workflow context: ${workflowText}. Recent bounded conversation context: ${JSON.stringify(turns)}`;
}

async function modelInterpretation(
  message: string,
  workflow: SemanticWorkflowContext | undefined,
  priorTurns: SemanticPriorTurn[],
): Promise<{ interpretation: SemanticInterpretation; usage: SemanticInterpretationRun["usage"] } | null> {
  if (!llmConfigured()) return null;
  const model = modelForCapability("fast");
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!model || !apiKey) return null;
  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.min(4_000, Math.max(800, Number(process.env.FRONTDESKWISE_SEMANTIC_INTERPRETATION_TIMEOUT_MS ?? 2_500))));
  try {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      signal: controller.signal,
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 220,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: modelPrompt(workflow, priorTurns) },
          { role: "user", content: message.trim().slice(0, 800) },
        ],
      }),
    });
    if (!response.ok) return null;
    const payload = await response.json() as ChatCompletionResponse;
    const parsed = normalizeSemanticInterpretation(
      parseJson(payload.choices?.[0]?.message?.content ?? ""),
      { workflowActive: workflow?.activeWorkflow === true, priorTurnUsed: priorTurns.length > 0 },
    );
    if (!parsed) return null;
    return {
      interpretation: parsed,
      usage: {
        model,
        inputTokens: Number(payload.usage?.prompt_tokens ?? 0),
        outputTokens: Number(payload.usage?.completion_tokens ?? 0),
        estimatedCostUsd: semanticCostUsd(Number(payload.usage?.prompt_tokens ?? 0), Number(payload.usage?.completion_tokens ?? 0)),
        latencyMs: Date.now() - startedAt,
      },
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function interpretVisitorMessage(input: {
  message: string;
  workflow?: SemanticWorkflowContext;
  priorTurns?: SemanticPriorTurn[];
}): Promise<SemanticInterpretationRun> {
  const startedAt = Date.now();
  const message = input.message.trim();
  const priorTurns = (input.priorTurns ?? []).slice(-4);
  const deterministic = deterministicSemanticInterpretation(message, input.workflow);
  if (deterministic) {
    return {
      rawMessageRedacted: redactSemanticText(message),
      interpretation: deterministic,
      method: "deterministic_fast_path",
      confidencePolicy: confidencePolicy(deterministic.confidence),
      usage: { model: null, inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0, latencyMs: Date.now() - startedAt },
    };
  }

  const modelResult = await modelInterpretation(message, input.workflow, priorTurns);
  if (!modelResult) {
    const fallback = result("unknown", 0, {}, { priorTurnUsed: priorTurns.length > 0 });
    return {
      rawMessageRedacted: redactSemanticText(message),
      interpretation: fallback,
      method: "fallback",
      confidencePolicy: "fallback",
      fallbackReason: llmConfigured() ? "semantic_model_unavailable_or_invalid" : "semantic_model_not_configured",
      usage: { model: null, inputTokens: 0, outputTokens: 0, estimatedCostUsd: null, latencyMs: Date.now() - startedAt },
    };
  }

  const candidate = modelResult.interpretation;
  if (candidate.confidence < 0.6) {
    const fallback = result("unknown", candidate.confidence, {}, { priorTurnUsed: priorTurns.length > 0 });
    return {
      rawMessageRedacted: redactSemanticText(message),
      interpretation: fallback,
      candidate,
      method: "fallback",
      confidencePolicy: "fallback",
      fallbackReason: "semantic_confidence_below_threshold",
      usage: { ...modelResult.usage, latencyMs: Date.now() - startedAt },
    };
  }
  return {
    rawMessageRedacted: redactSemanticText(message),
    interpretation: candidate,
    candidate,
    method: "model",
    confidencePolicy: confidencePolicy(candidate.confidence),
    usage: { ...modelResult.usage, latencyMs: Date.now() - startedAt },
  };
}
