import "dotenv/config";
import { generateGroundedAnswer, hasDirectSensitiveEvidence, llmConfigured, routeQuestion, verifyGroundedAnswer } from "./model-routing.js";

const key = process.env.FRONTDESKWISE_BENCHMARK_OPENAI_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim();

if (!key) {
  console.error(JSON.stringify({ status: "SKIPPED_REQUIRED", component: "factual-generation", required: ["FRONTDESKWISE_BENCHMARK_OPENAI_API_KEY or OPENAI_API_KEY"] }, null, 2));
  process.exitCode = 1;
} else {
  process.env.OPENAI_API_KEY = key;
  const question = "What services does the business provide?";
  const context = "[Services page] The business provides appointment scheduling, customer support, and online requests.";
  const decision = routeQuestion({ question, hasMatch: true, confidenceScore: 0.95, candidateCount: 1 });
  const generation = llmConfigured() && decision.model
    ? await generateGroundedAnswer({ question, context, decision, intent: "services" })
    : null;
  const verification = generation
    ? await verifyGroundedAnswer({ question, answer: generation.answer, context })
    : null;
  const status = generation && verification?.grounded && hasDirectSensitiveEvidence(question, context) ? "PASS" : "FAIL";
  console.log(JSON.stringify({ status, component: "factual-generation", generationEvaluated: true, grounded: verification?.grounded ?? false, model: decision.model ?? null }, null, 2));
  if (status !== "PASS") process.exitCode = 1;
}
