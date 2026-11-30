import assert from "node:assert/strict";
import test from "node:test";
import { renderWorkflowCapturedContext } from "../src/workflow-context-copy.js";

test("workflow context uses normalized, grammatical labels", () => {
  assert.equal(
    renderWorkflowCapturedContext({ businessType: "Barbershop", software: "No", goal: "More bookings" }),
    "you’re in a barbershop, you’re not using salon software yet, and your main goal is getting more bookings",
  );
  assert.equal(
    renderWorkflowCapturedContext({ businessType: "Small salon", software: "Mindbody", goal: "Online booking + reminders" }),
    "you’re in a small salon, you’re using Mindbody, and your main goal is online booking and reminders",
  );
});
