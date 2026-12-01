import assert from "node:assert/strict";
import { actionCapability, actionCompletionType } from "../src/action-capabilities.js";
import { extractWebsiteActions } from "../src/website-actions.js";
import { validateWorkflowTenantIsolation } from "../src/workflow-isolation.js";
import { generateWorkflow } from "../../web/src/workflow-generator.ts";

const forbiddenHuddleLeakage = ["swim", "swimmer", "parent", "child age", "ability", "jackrabbit", "class availability", "waitlist", "swim location", "swim schedule"];

function generateBritishSwim() {
  return generateWorkflow(
    "Help parents find the right swim lesson for their child and move them toward registration. Ask about age, ability, location, and schedule, then use Jackrabbit for verified class availability.",
    [],
    {
      organizationId: "cert-org", businessId: "british-swim", actionId: "swim-action", actionName: "Find the right swim lesson", actionType: "enroll", availableProviders: ["jackrabbit"],
      selectedAction: { id: "swim-action", key: "enroll_child", name: "Find the right swim lesson", actionType: "enroll", executionMode: "PROVIDER_FLOW", provider: "jackrabbit" },
      businessContext: { organizationId: "cert-org", businessId: "british-swim", businessName: "British Swim School", summary: "Swim lessons and enrollment for children." },
    },
  );
}

function generateHuddleMate() {
  return generateWorkflow(
    "Help visitors understand whether HuddleMate fits their use case, answer verified questions about features, pricing, document/context support, and guide interested visitors to the verified signup page.",
    [],
    {
      organizationId: "cert-org", businessId: "huddlemate", actionId: "huddle-action", actionName: "Try HuddleMate Free", actionType: "request_demo", completionType: "link", completionUrl: "https://app.huddlemate.ai/signup", completionLabel: "Try HuddleMate Free",
      selectedAction: { id: "huddle-action", key: "request_demo", name: "Try HuddleMate Free", actionType: "request_demo", executionMode: "DIRECT_LINK", completionType: "link", destination: "https://app.huddlemate.ai/signup", provider: null },
      businessContext: { organizationId: "cert-org", businessId: "huddlemate", businessName: "HuddleMate", businessType: "software", summary: "AI assistant for interviews, sales calls, meetings, and trivia using resumes, job descriptions, notes, and documents.", pricing: { verified: true }, knowledgeSummary: [{ value: "Verified features and document support." }] },
    },
  );
}

function main(): void {
  const britishSwim = generateBritishSwim();
  const huddleMate = generateHuddleMate();
  const britishSwimAfterReturn = generateBritishSwim();
  const huddleText = JSON.stringify(huddleMate).toLowerCase();
  assert.equal(britishSwim.intent, "enrollment");
  assert.deepEqual(britishSwimAfterReturn, britishSwim, "switching back to British Swim must restore the unchanged tenant draft");
  assert.equal(huddleMate.name, "Help visitors get started with HuddleMate");
  assert.equal(huddleMate.validation.ok, true, JSON.stringify(huddleMate.validation.issues));
  assert.equal(huddleMate.steps.find((step) => step.type === "redirect")?.config?.destinationUrl, "https://app.huddlemate.ai/signup");
  assert.equal(huddleMate.provider, undefined);
  assert.equal(huddleMate.executionMode, undefined);
  for (const forbidden of forbiddenHuddleLeakage) assert.equal(huddleText.includes(forbidden), false, `cross-business leakage: ${forbidden}`);
  assert.match(huddleText, /interview|sales call|meeting|trivia/);
  assert.match(huddleText, /resume|job description|notes|documents/);

  const urlCandidates = extractWebsiteActions('<a href="https://app.huddlemate.ai/signup">Try HuddleMate Free</a><a href="https://booking.example.com/start">Book an appointment</a>', "https://huddlemate.ai/");
  assert.equal(urlCandidates.find((candidate) => /huddlemate/i.test(candidate.label))?.provider, null);
  assert.equal(urlCandidates.find((candidate) => candidate.destination?.url === "https://booking.example.com/start")?.provider, null);

  const linkAction = { executionMode: "DIRECT_LINK", provider: "app.huddlemate.ai", destination: { url: "https://app.huddlemate.ai/signup" }, completion: { createLead: false, leadStatus: "new", message: "", notifyStaff: false, linkUrl: "https://app.huddlemate.ai/signup", completionMode: "external_provider" }, actionType: "request_demo", key: "request_demo", name: "Try HuddleMate Free", description: "", fields: [], steps: [] } as any;
  assert.equal(actionCompletionType(linkAction), "link");
  assert.equal(actionCapability(linkAction).provider, null);
  assert.deepEqual(validateWorkflowTenantIsolation({ ...linkAction, businessId: "british-swim" }, { businessId: "huddlemate", businessName: "HuddleMate" }), { ok: false, code: "business_mismatch", identifier: "british-swim" });

  console.log(JSON.stringify({ certification: "workflow-generation", pass: true, scenarios: ["British Swim → HuddleMate → British Swim"], huddleMateWorkflowName: huddleMate.name, completionType: actionCompletionType(linkAction), destination: "https://app.huddlemate.ai/signup" }, null, 2));
}

main();
