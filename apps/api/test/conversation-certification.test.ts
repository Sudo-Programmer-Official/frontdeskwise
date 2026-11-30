import assert from "node:assert/strict";
import test from "node:test";
import { createActionState, type ActionFlow } from "../src/action-flows.js";
import { decideConversationRoute } from "../src/conversation-orchestrator.js";
import { assessExperienceSignals } from "../src/experience-signals.js";

const abilityWorkflow = {
  id: "ability-workflow",
  key: "enroll_child",
  actionType: "enroll",
  name: "Enroll a child",
  description: "Find a lesson.",
  triggerPhrases: ["enroll"],
  triggerIntents: ["enrollment"],
  captureMode: "conversational",
  fields: [{ id: "ability", key: "ability", label: "Ability", type: "select", required: true, question: "How comfortable?", options: ["Beginner", "Can swim with help", "Can swim independently"] }],
  steps: [{ id: "ability-step", type: "capture", fieldKey: "ability" }],
  completion: { createLead: false, leadStatus: "new", message: "", notifyStaff: false },
  mode: "transactional",
  executionMode: "PROVIDER_FLOW",
  destination: null,
  provider: "jackrabbit",
  priority: 1,
  requiredFields: ["ability"],
  conditions: [],
  safetyPolicy: "standard",
  sourceUrl: null,
  evidence: [],
  confidence: 1,
  enabled: true,
  createdAt: "2026-11-30T00:00:00.000Z",
  updatedAt: "2026-11-30T00:00:00.000Z",
} as ActionFlow;

test("conversation state-machine certification matrix keeps turn classes disjoint", () => {
  const matrix = [
    ["hi", "CONVERSATIONAL", "GREETING", false],
    ["hello", "CONVERSATIONAL", "GREETING", false],
    ["thanks", "GENERAL_QUESTION", "ACKNOWLEDGEMENT", false],
    ["bye", "CONVERSATIONAL", "CLOSE", false],
    ["How much does SalonFlow cost?", "GENERAL_QUESTION", null, true],
    ["I want to talk to someone", "HUMAN_HANDOFF", null, false],
  ] as const;
  for (const [message, route, intent, fallbackEligible] of matrix) {
    const decision = decideConversationRoute({ message });
    assert.equal(decision.route, route, message);
    assert.equal(decision.detectedConversationalIntent, intent, message);
    assert.equal(decision.fallbackEligible, fallbackEligible, message);
  }

  const state = createActionState(abilityWorkflow);
  const workflow = decideConversationRoute({ message: "Can swim with help", activeAction: abilityWorkflow, actionState: state });
  assert.equal(workflow.route, "WORKFLOW_CONTINUATION");
  assert.equal(workflow.resolver?.canonicalValue, "Can swim with help");
  assert.equal(workflow.generalRouterBypassed, true);

  const knowledgeInterruption = decideConversationRoute({ message: "How much does it cost?", activeAction: abilityWorkflow, actionState: state });
  assert.equal(knowledgeInterruption.route, "INTERRUPTION");
  assert.equal(knowledgeInterruption.fallbackEligible, true);
});

test("frustration certification requires evidence beyond neutral repetition", () => {
  const greetings = assessExperienceSignals({ message: "hi", previousUserMessages: ["hi", "hi"] });
  assert.equal(greetings.runtimeAdaptation.strategy, "none");
  assert.equal(greetings.signals.length, 0);

  const repeatedQuestion = assessExperienceSignals({ message: "You keep asking me the same thing", previousUserMessages: ["What is the class time?"] });
  assert.ok(repeatedQuestion.frustrationScore > 0);
  assert.equal(repeatedQuestion.likelyCause, "general_frustration");

  const abuse = assessExperienceSignals({ message: "Fuck off, this is useless." });
  assert.equal(abuse.runtimeAdaptation.strategy, "calm_boundary");

  const providerFailure = assessExperienceSignals({ message: "Please help", result: { providerStatus: "failed" } });
  assert.ok(providerFailure.signals.some((signal) => signal.type === "provider_error"));
});
