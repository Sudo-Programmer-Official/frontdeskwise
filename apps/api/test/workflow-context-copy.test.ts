import assert from "node:assert/strict";
import test from "node:test";
import { renderWorkflowCapturedContext } from "../src/workflow-context-copy.js";

test("workflow context uses normalized, grammatical labels", () => {
  assert.equal(
    renderWorkflowCapturedContext({ businessType: "Barbershop", software: "nope", goal: "More bookings" }),
    "you run a barbershop, you’re not using salon software today, and your main goal is getting more bookings",
  );
  assert.equal(
    renderWorkflowCapturedContext({ businessType: "Small salon", software: "MINDBODY", goal: "Online booking + reminders" }),
    "you run a small salon, you’re using Mindbody, and your main goal is online booking and reminders",
  );
});

test("workflow context renders software aliases from their canonical meaning", () => {
  for (const answer of ["no", "nope", "nah", "not using anything", "starting from scratch"]) {
    assert.match(
      renderWorkflowCapturedContext({ businessType: "Barbershop", software: answer, goal: "Online booking" }),
      /you’re not using salon software today/,
    );
  }

  for (const answer of ["mind body", "mindbody", "MindBody"]) {
    assert.match(
      renderWorkflowCapturedContext({ businessType: "Barbershop", software: answer, goal: "Online booking" }),
      /you’re using Mindbody/,
    );
  }
});
