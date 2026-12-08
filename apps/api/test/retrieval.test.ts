import assert from "node:assert/strict";
import test from "node:test";
import { capabilityForPurpose, capabilityForRoute, hasDirectSensitiveEvidence, modelForCapability, modelForPurpose, parseGroundingDecision, routeQuestion } from "../src/model-routing.js";
import {
  answerabilityDecision,
  citationMatches,
  classifyQuestionIntent,
  rankMatches,
  sourceSemanticType,
  type RetrievalSource,
} from "../src/retrieval.js";

const sources: RetrievalSource[] = [
  { id: "terms", url: "https://sudo-programmer.com/terms", title: "Terms of Service", pageType: "policy" },
  { id: "home", url: "https://sudo-programmer.com/", title: "Sudo Programmer | AI Automation for Growing Businesses", pageType: "web_page" },
  { id: "services", url: "https://sudo-programmer.com/services", title: "Services | Sudo Programmer", pageType: "service" },
  { id: "solutions", url: "https://sudo-programmer.com/solutions", title: "Solutions | Sudo Programmer", pageType: "service" },
  { id: "voice", url: "https://sudo-programmer.com/blog/voice-reminders", title: "Voice reminders", pageType: "web_page" },
];

test("classifies business service questions as services intent", () => {
  assert.equal(classifyQuestionIntent("What services does Sudo Programmer offer?"), "services");
  assert.equal(classifyQuestionIntent("I have a software engineering interview tomorrow. Can this help me?"), "services");
  assert.equal(classifyQuestionIntent("What are your cancellation policy terms?"), "policy");
  assert.equal(classifyQuestionIntent("Compare Core, Growth, and Complete."), "pricing");
  for (const question of [
    "How much does it cost?",
    "What's the price?",
    "What's the pricing?",
    "How much per hour?",
    "What's the charge per hour?",
    "What's the hourly rate?",
    "What's the rate per hour?",
    "What do you charge?",
    "What's the cost per minute?",
    "What's the usage cost?",
    "Is there a paid plan?",
    "What's the Standard price?",
    "What's the Enterprise price?",
    "Is it free forever?",
  ]) {
    assert.equal(classifyQuestionIntent(question), "pricing", question);
  }
  assert.equal(classifyQuestionIntent("What permissions does PlanCraftAI use?"), "permissions");
  assert.equal(classifyQuestionIntent("Does PlanCraftAI work with calendars?"), "calendar");
  assert.equal(classifyQuestionIntent("Does PlanCraftAI support reminders?"), "reminders");
  assert.equal(classifyQuestionIntent("Can I create tasks using voice?"), "voice");
});

test("classifies onboarding language as getting_started without exact-string matching", () => {
  for (const question of [
    "How do I get started with PlanCraftAI?",
    "How do I start?",
    "Where should I begin?",
    "How can I try PlanCraftAI?",
    "What do I do first?",
    "How do I use the app?",
    "How does PlanCraftAI work?",
  ]) {
    assert.equal(classifyQuestionIntent(question), "getting_started", question);
  }
});

test("recognizes a homepage and keeps legal pages distinct", () => {
  assert.equal(sourceSemanticType(sources[1]), "homepage");
  assert.equal(sourceSemanticType(sources[0]), "policy");
  assert.equal(sourceSemanticType(sources[2]), "service");
  assert.equal(sourceSemanticType(sources[3]), "solution");
});

test("service intent outranks and filters Terms of Service", () => {
  const matches = [
    { chunk: { sourceId: "terms", content: "Our services are governed by these Terms of Service." }, score: 1, evidenceScore: 0.95 },
    { chunk: { sourceId: "home", content: "Sudo Programmer provides AI automation and custom software." }, score: 0.8, evidenceScore: 0.75 },
    { chunk: { sourceId: "services", content: "Sudo Programmer offers AI automation, software, and integrations." }, score: 0.6, evidenceScore: 0.7 },
  ];
  const ranked = rankMatches(matches, sources, "services");
  assert.deepEqual(ranked.map((match) => match.chunk.sourceId), ["services", "home"]);
  assert.ok(!ranked.some((match) => match.chunk.sourceId === "terms"));
  assert.deepEqual(citationMatches(ranked, sources, "services").map((match) => match.chunk.sourceId), ["services", "home"]);
});

test("legal intent can still select Terms of Service", () => {
  const ranked = rankMatches([
    { chunk: { sourceId: "terms", content: "These Terms govern use of the service." }, score: 0.4, evidenceScore: 0.8 },
    { chunk: { sourceId: "services", content: "Our services include AI automation." }, score: 0.9, evidenceScore: 0.9 },
  ], sources, "policy");
  assert.equal(ranked[0]?.chunk.sourceId, "terms");
});

test("pricing and permissions do not fall back to unrelated web pages", () => {
  const unrelated = { chunk: { sourceId: "voice", content: "Voice reminders help people review unfinished tasks." }, score: 0.95, evidenceScore: 0.9 };
  assert.deepEqual(rankMatches([unrelated], sources, "pricing"), []);
  assert.deepEqual(rankMatches([unrelated], sources, "policy"), []);
});

test("title-only web shells cannot satisfy an answerability decision", () => {
  const shell = {
    sourceId: "home",
    content: "Salon Management Software for More Bookings | SalonFlow",
    metadata: { pageType: "web_page", tokenCount: 8 },
  };
  const decision = answerabilityDecision(
    [{ chunk: shell, score: 0.9, evidenceScore: 0.9 }],
    sources,
    "services",
  );
  assert.equal(decision.answerable, false);
  assert.equal(decision.reason, "insufficient_content_quality");
});

test("getting started filters legal pages and combines corroborating product chunks", () => {
  const matches = [
    { chunk: { sourceId: "home", content: "Try it free and start with a task." }, score: 0.4, evidenceScore: 0.34 },
    { chunk: { sourceId: "services", content: "Create tasks naturally and organize your daily plan." }, score: 0.35, evidenceScore: 0.3 },
    { chunk: { sourceId: "terms", content: "Use of the service is subject to these terms." }, score: 0.9, evidenceScore: 0.95 },
  ];
  const ranked = rankMatches(matches, sources, "getting_started");
  assert.deepEqual(ranked.map((match) => match.chunk.sourceId), ["home", "services"]);
  const decision = answerabilityDecision(ranked, sources, "getting_started");
  assert.equal(decision.answerable, true);
  assert.equal(decision.reason, "multi_source_relevant_evidence");
});

test("grounding verification fails closed on anything except SUPPORTED", () => {
  assert.equal(parseGroundingDecision("SUPPORTED"), true);
  assert.equal(parseGroundingDecision("SUPPORTED\n"), true);
  assert.equal(parseGroundingDecision("UNSUPPORTED"), false);
  assert.equal(parseGroundingDecision("I think this is supported"), false);
});

test("sensitive claims require direct evidence for the requested qualifier", () => {
  const plans = "Core costs $65 per month. Growth costs $99 per month. No credit card is required.";
  assert.equal(hasDirectSensitiveEvidence("What exact enterprise price does this cost?", plans), false);
  assert.equal(hasDirectSensitiveEvidence("Does this sell my data to advertisers?", "We use personal data to provide the service."), false);
  assert.equal(hasDirectSensitiveEvidence("Does this process customer credit card payments?", plans), false);
  assert.equal(hasDirectSensitiveEvidence("Does this integrate with Mindbody?", "We offer online booking and reminders."), false);
  assert.equal(hasDirectSensitiveEvidence("What does this cost?", plans), true);
  assert.equal(hasDirectSensitiveEvidence("Does this sell my data?", "We do not sell personal data to advertisers."), true);
});

test("model routing keeps clear FAQs cheap and sends lead qualification to tier 2", () => {
  assert.equal(routeQuestion({ question: "What are your hours?", hasMatch: true, confidenceScore: 0.9, candidateCount: 8 }).route, "tier1");
  assert.equal(routeQuestion({ question: "We need help automating our intake workflow", hasMatch: true, confidenceScore: 0.9, candidateCount: 2 }).reason, "lead_qualification");
});

test("model capabilities keep provider IDs out of routing policy", () => {
  assert.equal(capabilityForRoute("tier0"), null);
  assert.equal(capabilityForRoute("tier1"), "fast");
  assert.equal(capabilityForRoute("tier2"), "balanced");
  assert.equal(capabilityForPurpose("runtime"), "fast");
  assert.equal(capabilityForPurpose("workflow_generation"), "reasoning");

  const keys = [
    "OPENAI_API_KEY",
    "FRONTDESKWISE_LLM_ENABLED",
    "FRONTDESKWISE_MODEL_FAST",
    "FRONTDESKWISE_MODEL_BALANCED",
    "FRONTDESKWISE_MODEL_REASONING",
    "FRONTDESKWISE_LLM_MODEL_TIER1",
    "FRONTDESKWISE_LLM_MODEL_TIER2",
  ];
  const previous = new Map(keys.map((key) => [key, process.env[key]]));
  try {
    process.env.OPENAI_API_KEY = "test-key";
    delete process.env.FRONTDESKWISE_LLM_ENABLED;
    process.env.FRONTDESKWISE_MODEL_FAST = "fast-test-model";
    process.env.FRONTDESKWISE_MODEL_BALANCED = "balanced-test-model";
    process.env.FRONTDESKWISE_MODEL_REASONING = "reasoning-test-model";
    delete process.env.FRONTDESKWISE_LLM_MODEL_TIER1;
    delete process.env.FRONTDESKWISE_LLM_MODEL_TIER2;

    assert.equal(modelForCapability("fast"), "fast-test-model");
    assert.equal(modelForCapability("balanced"), "balanced-test-model");
    assert.equal(modelForCapability("reasoning"), "reasoning-test-model");
    assert.equal(modelForPurpose("runtime"), "fast-test-model");
    assert.equal(modelForPurpose("workflow_repair"), "reasoning-test-model");

    delete process.env.FRONTDESKWISE_MODEL_FAST;
    process.env.FRONTDESKWISE_LLM_MODEL_TIER1 = "legacy-fast-model";
    assert.equal(modelForCapability("fast"), "legacy-fast-model");
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
