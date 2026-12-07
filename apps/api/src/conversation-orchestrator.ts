import { classifyVisitorRequest, isPlanSelectionWorkflow, type ActionFlow, type ConversationActionState } from "./action-flows.js";
import { isExplicitHumanRequest } from "./handoff-policy.js";
import { classifyQuestionIntent, type RetrievalIntent } from "./retrieval.js";
import { currentWorkflowStep, resolveWorkflowValue, workflowNextBestAction, type WorkflowNextBestAction, type WorkflowValueResolution } from "./workflow-engine.js";
import { handoffSuppressesAi, type RuntimeHandoffState } from "./conversation-runtime.js";
import { classifyConversationalIntent, isAcknowledgement, type ConversationalIntent } from "./conversation-state.js";

export { isAcknowledgement } from "./conversation-state.js";

export type ConversationRoute = "CONVERSATIONAL" | "GENERAL_QUESTION" | "WORKFLOW_CONTINUATION" | "INTERRUPTION" | "EXPLICIT_ACTION" | "HUMAN_HANDOFF" | "PROVIDER_RESULT";

export type ConversationOrchestrationInput = {
  message: string;
  activeAction?: ActionFlow | null;
  actionState?: ConversationActionState | null;
  handoffState?: RuntimeHandoffState;
  providerResult?: boolean;
};

export type ConversationOrchestrationDecision = {
  route: ConversationRoute;
  conversationalIntent: RetrievalIntent | "general";
  detectedConversationalIntent: ConversationalIntent | null;
  actionIntent: string;
  requestMode: "informational" | "transactional";
  confidence: number;
  reason: string;
  preserveWorkflowState: boolean;
  activeWorkflowId: string | null;
  currentStepId: string | null;
  nextBestAction: WorkflowNextBestAction | null;
  interruptionIntent: RetrievalIntent | null;
  handoffState: RuntimeHandoffState;
  pendingStepId: string | null;
  resolver: WorkflowValueResolution | null;
  generalRouterBypassed: boolean;
  fallbackEligible: boolean;
};

const interruptionIntents = new Set<RetrievalIntent>([
  "services", "hours", "contact", "location", "pricing", "permissions", "privacy", "support", "policy",
  "reminders", "calendar", "voice", "teams",
]);

function questionLike(message: string): boolean {
  const value = message.trim();
  const openQuestion = /^(?:how|what(?:'s|s)?|when|where|why|who|tell me|explain)\b/i.test(value);
  const auxiliaryQuestion = /^(?:is|are|can|could|does|do)\b/i.test(value)
    && (/\?\s*$/.test(value) || /^(?:is|are|can|could|does|do)\s+(?:you|we|they|this|that|it|there|the|a|an|my|your|our|any)\b/i.test(value));
  return openQuestion
    || auxiliaryQuestion
    // A workflow answer can begin with a word such as "Can" (for example,
    // "Can swim with help"). Treat a question embedded after an answer as
    // knowledge only when it has actual interrogative syntax.
    || /\b(?:how|what(?:'s|s)?|when|where|why|who|is|are|can|could|does|do|tell me|explain)\b[^.!?]{0,140}\?\s*$/i.test(value);
}

/**
 * Corrections are workflow answers even when they contain a knowledge intent
 * such as "reminders". Keep the check narrow so "Actually, what does..."
 * remains a knowledge question.
 */
export function isWorkflowCorrection(message: string): boolean {
  const value = message.trim();
  const prefix = /^(?:actually|rather|instead|correction|to clarify|on second thought)\b\s*,?\s*/i;
  if (!prefix.test(value)) return false;
  const remainder = value.replace(prefix, "").trim();
  return Boolean(remainder) && !questionLike(remainder) && !/[?]$/.test(value);
}

function standaloneKnowledgeQuestion(message: string, intent: RetrievalIntent): boolean {
  if (!interruptionIntents.has(intent)) return false;
  // Keep this list disjoint from common workflow option labels such as
  // "Reminders" and "Team". Those should remain answers when they are sent
  // as literal selections.
  return /^(?:pricing|price|prices|cost|costs|how much|fees?|rates?|hours?|location|address|contact|support|privacy|permissions?|policy|policies|cancel(?:lation)?|refunds?)\s*[?!.]*$/i.test(message.trim());
}

function hasActiveWorkflow(action?: ActionFlow | null, state?: ConversationActionState | null): boolean {
  return Boolean(action?.steps?.length && state && state.status === "active");
}

function pendingWorkflowResolution(
  action: ActionFlow | null | undefined,
  state: ConversationActionState | null | undefined,
  message: string,
): { stepId: string | null; resolution: WorkflowValueResolution | null } {
  if (!action || !state || state.status !== "active" || !action.steps?.length) return { stepId: null, resolution: null };
  const step = currentWorkflowStep(action, state);
  if (!step?.fieldKey) return { stepId: step?.id ?? null, resolution: null };
  const field = action.fields.find((candidate) => candidate.key === step.fieldKey || candidate.id === step.fieldKey);
  return { stepId: step.id, resolution: field ? resolveWorkflowValue(field, message) : null };
}

/**
 * Detects a conversational exit from an active journey. This intentionally
 * stays narrower than generic gratitude or abandonment language so a visitor
 * can still say "thanks" without being asked for contact details.
 */
export function isExitRescueIntent(message: string): boolean {
  return /\b(?:i(?:'|’)ll|i will|maybe|let me|need to|gotta|have to|not right now|i(?:'|’)m|i am)\b.{0,32}\b(?:check|think|come back|do this|go|leave|pause|later|next time|leaving|going)\b|\b(?:maybe later|maybe next time|not right now|i have to go|i need to go|gotta go|let me think|i(?:'|’)ll think about it|i(?:'|’)ll check later|i(?:'|’)ll come back later|i(?:'|’)ll do this later|pause this|stop for now)\b/i.test(message.trim());
}

/** The visitor declined the save-progress offer; do not keep prompting. */
export function isExitRescueDecline(message: string): boolean {
  return /^(?:no|no thanks|no,? thanks|don(?:'|’)t save(?: it)?|do not save(?: it)?|skip(?: it)?|leave it|not now)\s*[.!?]*$/i.test(message.trim());
}

/**
 * Exit rescue is reserved for a journey with enough signal to be useful to a
 * teammate later. Contact fields themselves do not count as qualification.
 */
export function workflowHasMeaningfulEngagement(action: ActionFlow, state: ConversationActionState): boolean {
  const configuredNonContactKeys = new Set(
    (action.fields ?? [])
      .filter((field) => !/^(email|phone|name|parent_name)$/i.test(field.key))
      .map((field) => field.key),
  );
  const capturedQualification = Object.entries(state.values).filter(([key, value]) => configuredNonContactKeys.has(key) && Boolean(value?.trim())).length;
  if (capturedQualification >= 2) return true;
  if (state.selectedActionResourceId || state.providerFallback || Object.keys(state.lookupResults ?? {}).length) return true;
  if ((state.interruptionStack ?? []).some((item) => item.intent === "pricing")) return true;
  const completedQualificationSteps = (state.completedStepIds ?? []).filter((stepId) => {
    const step = action.steps?.find((candidate) => candidate.id === stepId);
    return Boolean(step?.fieldKey && !/^(email|phone|name|parent_name)$/i.test(step.fieldKey));
  }).length;
  return completedQualificationSteps >= 2;
}

function workflowMatchesActionIntent(action: ActionFlow, actionIntent: string, message: string): boolean {
  const haystack = `${action.key} ${action.actionType} ${action.name}`.toLowerCase();
  if (actionIntent === "plan_selection") return isPlanSelectionWorkflow(action);
  if (actionIntent === "enrollment") return /enroll|registration|student|lesson/.test(haystack);
  if (actionIntent === "booking") return /book|appointment|schedule|tour/.test(haystack);
  if (actionIntent === "quote") return /quote|estimate/.test(haystack);
  if (actionIntent === "demo") {
    return /demo|trial/.test(haystack)
      || (action.steps ?? []).some((step) => step.config?.trigger === "explicit_guided_demo_request");
  }
  if (actionIntent === "waitlist") return /waitlist|wait/.test(haystack);
  if (actionIntent === "lead") return /lead|contact|team/.test(haystack);
  if (actionIntent === "general" && /\b(try|start|see|view|explore|open|go ahead|ready)\b/i.test(message)) {
    return (action.steps ?? []).some((step) => step.type === "redirect" && step.config?.normalConversionEndpoint === true);
  }
  return false;
}

/**
 * Classifies the visitor message without mutating workflow state. The active
 * journey is an independent input, so a side question can be routed to
 * knowledge while preserving the exact workflow cursor.
 */
export function decideConversationRoute(input: ConversationOrchestrationInput): ConversationOrchestrationDecision {
  const message = input.message.trim();
  // Human requests are a platform-level escape hatch. Resolve this intent
  // before any knowledge or action classification can claim the turn.
  const explicitHumanRequest = isExplicitHumanRequest(message);
  const request = classifyVisitorRequest(message);
  const conversationalIntent = classifyQuestionIntent(message);
  const detectedConversationalIntent = classifyConversationalIntent(message);
  const active = hasActiveWorkflow(input.activeAction, input.actionState);
  const currentStep = active && input.activeAction && input.actionState ? currentWorkflowStep(input.activeAction, input.actionState) : null;
  const activeWorkflowId = input.actionState?.actionId ?? input.activeAction?.id ?? null;
  const currentStepId = currentStep?.id ?? input.actionState?.currentStepId ?? null;
  const nextBestAction = currentStep && input.activeAction ? workflowNextBestAction(input.activeAction, currentStep) : null;
  const handoffState = input.handoffState ?? "AI_ACTIVE";
  const isCorrection = active && isWorkflowCorrection(message);
  const explicitExit = active && isExitRescueIntent(message);
  const explicitIntentSwitch = active
    && !isCorrection
    && request.mode === "transactional"
    && request.actionIntent !== "general"
    && !workflowMatchesActionIntent(input.activeAction!, request.actionIntent, message);
  const pending = explicitHumanRequest || input.providerResult || handoffSuppressesAi(handoffState) || explicitExit || explicitIntentSwitch
    ? { stepId: currentStepId, resolution: null }
    : pendingWorkflowResolution(input.activeAction, input.actionState, message);
  const workflowMeta = { pendingStepId: pending.stepId, resolver: pending.resolution };
  const questionLikeTurn = questionLike(message);
  const questionShapedPendingValue = /^(?:how|what(?:'s|s)?|when|where|why|who|is|are|can|could|does|do|tell me|explain)\b/i.test(message);
  const pendingKnowledgeQuestion = active
    && pending.resolution?.status === "MATCHED"
    && questionLikeTurn
    && (interruptionIntents.has(conversationalIntent) || request.mode === "informational");

  // A waiting notification is not a reply lock. Only an active staff-owned
  // conversation prevents customer-facing AI routing.
  if (handoffSuppressesAi(handoffState)) {
    return {
      route: "HUMAN_HANDOFF",
      conversationalIntent,
      actionIntent: request.actionIntent,
      requestMode: request.mode,
      confidence: 1,
      reason: "handoff_state_active",
      preserveWorkflowState: active,
      activeWorkflowId,
      currentStepId,
      nextBestAction,
      interruptionIntent: null,
      handoffState,
      ...workflowMeta,
      generalRouterBypassed: false,
      detectedConversationalIntent,
      fallbackEligible: false,
    };
  }

  if (input.providerResult) {
    return {
      route: "PROVIDER_RESULT",
      conversationalIntent,
      actionIntent: request.actionIntent,
      requestMode: request.mode,
      confidence: 1,
      reason: "provider_result",
      preserveWorkflowState: active,
      activeWorkflowId,
      currentStepId,
      nextBestAction,
      interruptionIntent: null,
      handoffState,
      ...workflowMeta,
      generalRouterBypassed: false,
      detectedConversationalIntent,
      fallbackEligible: false,
    };
  }

  if (explicitHumanRequest) {
    return {
      route: "HUMAN_HANDOFF",
      conversationalIntent,
      actionIntent: request.actionIntent,
      requestMode: request.mode,
      confidence: 0.99,
      reason: "explicit_human_request",
      preserveWorkflowState: active,
      activeWorkflowId,
      currentStepId,
      nextBestAction,
      interruptionIntent: null,
      handoffState,
      ...workflowMeta,
      generalRouterBypassed: false,
      detectedConversationalIntent,
      fallbackEligible: false,
    };
  }

  if (isAcknowledgement(message)) {
    return {
      route: active ? "WORKFLOW_CONTINUATION" : "GENERAL_QUESTION",
      conversationalIntent,
      actionIntent: request.actionIntent,
      requestMode: request.mode,
      confidence: 1,
      reason: "acknowledgement",
      preserveWorkflowState: active,
      activeWorkflowId,
      currentStepId,
      nextBestAction,
      interruptionIntent: null,
      handoffState,
      ...workflowMeta,
      generalRouterBypassed: false,
      detectedConversationalIntent,
      fallbackEligible: false,
    };
  }

  // Social turns are complete customer interactions. They preserve an active
  // workflow cursor, but never enter retrieval, provider execution, or the
  // safe knowledge fallback path.
  if (detectedConversationalIntent === "GREETING" || detectedConversationalIntent === "CLOSE") {
    return {
      route: "CONVERSATIONAL",
      conversationalIntent,
      detectedConversationalIntent,
      actionIntent: request.actionIntent,
      requestMode: request.mode,
      confidence: 1,
      reason: detectedConversationalIntent === "GREETING" ? "greeting" : "conversational_close",
      preserveWorkflowState: active,
      activeWorkflowId,
      currentStepId,
      nextBestAction,
      interruptionIntent: null,
      handoffState,
      ...workflowMeta,
      generalRouterBypassed: true,
      fallbackEligible: false,
    };
  }

  // A pending field owns a valid or ambiguous answer, even when the sentence
  // starts with a question word such as "Can". The general router must not
  // turn either case into retrieval or support fallback.
  if (active && pending.resolution?.status === "MATCHED" && !pendingKnowledgeQuestion) {
    return {
      route: "WORKFLOW_CONTINUATION",
      conversationalIntent,
      actionIntent: request.actionIntent,
      requestMode: request.mode,
      confidence: pending.resolution.confidence,
      reason: questionShapedPendingValue ? "pending_workflow_value_matched" : "active_workflow_has_priority",
      preserveWorkflowState: true,
      activeWorkflowId,
      currentStepId,
      nextBestAction,
      interruptionIntent: null,
      handoffState,
      ...workflowMeta,
      generalRouterBypassed: true,
      detectedConversationalIntent,
      fallbackEligible: false,
    };
  }
  if (active && pending.resolution?.status === "AMBIGUOUS") {
    return {
      route: "WORKFLOW_CONTINUATION",
      conversationalIntent,
      actionIntent: request.actionIntent,
      requestMode: request.mode,
      confidence: pending.resolution.confidence,
      reason: "pending_workflow_value_ambiguous",
      preserveWorkflowState: true,
      activeWorkflowId,
      currentStepId,
      nextBestAction,
      interruptionIntent: null,
      handoffState,
      ...workflowMeta,
      generalRouterBypassed: true,
      detectedConversationalIntent,
      fallbackEligible: false,
    };
  }

  // Exit language is an explicit workflow interrupt. Keep the cursor intact
  // and let the existing exit-rescue flow decide whether to save progress.
  if (explicitExit) {
    return {
      route: "WORKFLOW_CONTINUATION",
      conversationalIntent,
      actionIntent: request.actionIntent,
      requestMode: request.mode,
      confidence: 0.98,
      reason: "explicit_workflow_exit",
      preserveWorkflowState: true,
      activeWorkflowId,
      currentStepId,
      nextBestAction,
      interruptionIntent: null,
      handoffState,
      ...workflowMeta,
      generalRouterBypassed: true,
      detectedConversationalIntent,
      fallbackEligible: false,
    };
  }

  // Intent keywords also occur in perfectly valid workflow answers (for
  // example, "I mainly need planning and reminders"). Only route a turn to
  // knowledge when it is shaped like a question or a standalone side-topic;
  // otherwise extraction must get the first chance to advance the workflow.
  const isKnowledgeQuestion = !isCorrection && (questionLike(message) || standaloneKnowledgeQuestion(message, conversationalIntent));
  const isInterruption = active && isKnowledgeQuestion && (interruptionIntents.has(conversationalIntent) || request.mode === "informational");
  if (isInterruption) {
    return {
      route: "INTERRUPTION",
      conversationalIntent,
      actionIntent: request.actionIntent,
      requestMode: request.mode,
      confidence: request.confidence,
      reason: "knowledge_question_during_active_workflow",
      preserveWorkflowState: true,
      activeWorkflowId,
      currentStepId,
      nextBestAction,
      interruptionIntent: conversationalIntent,
      handoffState,
      ...workflowMeta,
      generalRouterBypassed: false,
      detectedConversationalIntent,
      fallbackEligible: true,
    };
  }

  // "I need ..." is classified as transactional for new conversations, but
  // while a qualification workflow is active it is commonly the visitor's
  // answer to the current field (for example, their main goal). Keep that
  // field answer inside the workflow unless it is a distinct knowledge or
  // action intent.
  const looksLikeActiveWorkflowAnswer = active && request.actionIntent === "general" && !isKnowledgeQuestion;
  if (active && (request.mode !== "transactional" || looksLikeActiveWorkflowAnswer || workflowMatchesActionIntent(input.activeAction!, request.actionIntent, message))) {
    return {
      route: "WORKFLOW_CONTINUATION",
      conversationalIntent,
      actionIntent: request.actionIntent,
      requestMode: request.mode,
      confidence: request.confidence,
      reason: "active_workflow_has_priority",
      preserveWorkflowState: true,
      activeWorkflowId,
      currentStepId,
      nextBestAction,
      interruptionIntent: null,
      handoffState,
      ...workflowMeta,
      generalRouterBypassed: false,
      detectedConversationalIntent,
      fallbackEligible: false,
    };
  }

  if (request.mode === "transactional") {
    return {
      route: "EXPLICIT_ACTION",
      conversationalIntent,
      actionIntent: request.actionIntent,
      requestMode: request.mode,
      confidence: request.confidence,
      reason: "explicit_transactional_request",
      preserveWorkflowState: active,
      activeWorkflowId,
      currentStepId,
      nextBestAction,
      interruptionIntent: null,
      handoffState,
      ...workflowMeta,
      generalRouterBypassed: false,
      detectedConversationalIntent,
      fallbackEligible: false,
    };
  }

  return {
    route: "GENERAL_QUESTION",
    conversationalIntent,
    actionIntent: request.actionIntent,
    requestMode: request.mode,
    confidence: request.confidence,
    reason: "general_knowledge_question",
    preserveWorkflowState: active,
    activeWorkflowId,
    currentStepId,
    nextBestAction,
    interruptionIntent: null,
    handoffState,
    ...workflowMeta,
    generalRouterBypassed: false,
    detectedConversationalIntent,
    fallbackEligible: true,
  };
}
