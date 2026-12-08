import assert from "node:assert/strict";
import test from "node:test";
import {
  deterministicSemanticInterpretation,
  normalizeSemanticInterpretation,
  redactSemanticText,
} from "../src/semantic-interpretation.js";

test("deterministic semantic fast path normalizes pricing entities", () => {
  const hourly = deterministicSemanticInterpretation("what do you charge per hour?");
  assert.equal(hourly?.intent, "pricing_query");
  assert.equal(hourly?.subIntent, "plan_price");
  assert.equal(hourly?.entities.billingUnit, "hour");

  const standard = deterministicSemanticInterpretation("what's the Standard plan cost?");
  assert.equal(standard?.intent, "pricing_query");
  assert.equal(standard?.entities.plan, "standard");
});

test("shared semantic interpretation supplies the action router with canonical mode and intent", () => {
  const pricing = deterministicSemanticInterpretation("what do you charge per hour?");
  assert.deepEqual(pricing?.action, {
    mode: "informational",
    intent: "quote",
    reason: "pricing_information_request",
  });

  const booking = deterministicSemanticInterpretation("could you book an appointment for next Tuesday?");
  assert.equal(booking?.intent, "action_request");
  assert.equal(booking?.action?.mode, "transactional");
  assert.equal(booking?.action?.intent, "booking");
});

test("deterministic high-priority handoff wins over general language", () => {
  const interpretation = deterministicSemanticInterpretation("Can somebody call me about the pricing?");
  assert.equal(interpretation?.intent, "human_handoff");
  assert.equal(interpretation?.entities.person, "human");
});

test("workflow context turns exact allowed values into workflow answers", () => {
  const interpretation = deterministicSemanticInterpretation("Can swim with help", {
    activeWorkflow: true,
    pendingField: "ability",
    allowedValues: ["Not comfortable in water", "Beginner", "Can swim with help"],
  });
  assert.equal(interpretation?.intent, "workflow_answer");
  assert.equal(interpretation?.entities.workflowField, "ability");
  assert.equal(interpretation?.entities.value, "Can swim with help");
  assert.equal(interpretation?.evidence?.workflowContextUsed, true);
});

test("semantic schema validation rejects workflow intents without workflow context", () => {
  assert.equal(normalizeSemanticInterpretation({ intent: "workflow_answer", entities: {}, confidence: 0.94 }), null);
  assert.equal(normalizeSemanticInterpretation({ intent: "pricing_query", entities: { billingUnit: "hour" }, confidence: 0.94 })?.entities.billingUnit, "hour");
  assert.equal(normalizeSemanticInterpretation({ intent: "not_a_real_intent", entities: {}, confidence: 0.94 }), null);
});

test("semantic telemetry redacts contact details and tokens", () => {
  const redacted = redactSemanticText("Call me at 212-555-0199 or me@example.com with sk-testtoken123456789");
  assert.equal(redacted.includes("212-555-0199"), false);
  assert.equal(redacted.includes("me@example.com"), false);
  assert.equal(redacted.includes("sk-testtoken123456789"), false);
});
