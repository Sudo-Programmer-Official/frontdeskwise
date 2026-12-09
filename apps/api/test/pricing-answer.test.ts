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

test("HuddleMate pricing renders free allowance, hourly usage, and contact sales", () => {
  const result = renderDeterministicPricingAnswer("HuddleMate", [
    { subject: "Free", valueText: "$0 · 5 free minutes per hour", value: { amount: 0, allowance: "5 free minutes per hour" } },
    { subject: "Standard", valueText: "$9.99/hour" },
    { subject: "Enterprise", valueText: "Contact sales", value: { type: "contact_sales" } },
  ], "what are your plans?");
  assert.equal(result?.answer, "HuddleMate has three plans: Free at $0 · 5 free minutes per hour, Standard at $9.99/hour, and Enterprise at Contact sales.");
});

test("broad HuddleMate pricing questions return the complete plan summary", () => {
  const result = renderDeterministicPricingAnswer("HuddleMate", [
    { subject: "Free", valueText: "$0 · 5 free minutes per hour", value: { amount: 0, allowance: "5 free minutes per hour" } },
    { subject: "Standard", valueText: "$9.99/hour" },
    { subject: "Enterprise", valueText: "Contact sales", value: { type: "contact_sales" } },
  ], "what's the pricing");
  assert.equal(result?.answer, "HuddleMate has three plans: Free at $0 · 5 free minutes per hour, Standard at $9.99/hour, and Enterprise at Contact sales.");
});

test("hourly HuddleMate questions return the hourly plan directly", () => {
  const result = renderDeterministicPricingAnswer("HuddleMate", [
    { subject: "Free", valueText: "$0 · 5 free minutes per hour", value: { amount: 0, allowance: "5 free minutes per hour" } },
    { subject: "Standard", valueText: "$9.99/hour" },
    { subject: "Enterprise", valueText: "Contact sales", value: { type: "contact_sales" } },
  ], "what's the charge per hour");
  assert.equal(result?.answer, "The Standard plan is $9.99/hour.");
  assert.equal(renderDeterministicPricingAnswer("HuddleMate", [
    { subject: "Free", valueText: "$0 · 5 free minutes per hour", value: { amount: 0, allowance: "5 free minutes per hour" } },
    { subject: "Standard", valueText: "$9.99/hour" },
    { subject: "Enterprise", valueText: "Contact sales", value: { type: "contact_sales" } },
  ], "whats the hourly rate")?.answer, "The Standard plan is $9.99/hour.");
});

test("free-forever HuddleMate questions answer the trial boundary", () => {
  const result = renderDeterministicPricingAnswer("HuddleMate", [
    { subject: "Free", valueText: "$0 · 5 free minutes per hour", value: { amount: 0, allowance: "5 free minutes per hour" } },
    { subject: "Standard", valueText: "$9.99/hour" },
    { subject: "Enterprise", valueText: "Contact sales", value: { type: "contact_sales" } },
  ], "is it free forever");
  assert.equal(result?.answer, "No. HuddleMate has three plans: Free at $0 · 5 free minutes per hour, Standard at $9.99/hour, and Enterprise at Contact sales.");
});
