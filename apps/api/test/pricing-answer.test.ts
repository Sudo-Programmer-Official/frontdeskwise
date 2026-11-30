import assert from "node:assert/strict";
import test from "node:test";
import { renderDeterministicPricingAnswer } from "../src/pricing-answer.js";

test("pricing regression renders the verified starting price without fact labels", () => {
  const result = renderDeterministicPricingAnswer("SalonFlow", [{
    subject: "Starting price",
    predicate: "starting price",
    valueText: "$65/month",
  }], "whats the cost");
  assert.equal(result?.answer, "SalonFlow starts at $65/month.");
});

test("pricing regression renders all verified named plans deterministically", () => {
  const result = renderDeterministicPricingAnswer("SalonFlow", [
    { subject: "Core", valueText: "$65/month" },
    { subject: "Growth", valueText: "$99/month" },
    { subject: "Complete", valueText: "$129/month" },
  ], "whats the cost");
  assert.equal(result?.answer, "SalonFlow has three plans: Core at $65/month, Growth at $99/month, and Complete at $129/month.");
});

test("generic pricing labels never become invented plan names", () => {
  const result = renderDeterministicPricingAnswer("SalonFlow", [
    { subject: "Starting price", valueText: "$65/month" },
    { subject: "fuller system", valueText: "$65/month" },
  ], "whats the cost");
  assert.equal(result?.answer, "SalonFlow starts at $65/month.");
  assert.deepEqual(result?.plans, []);
});
