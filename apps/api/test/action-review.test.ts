import assert from "node:assert/strict";
import test from "node:test";
import { actionsReviewComplete } from "../src/action-review.ts";

test("configured actions do not complete owner review", () => {
  assert.equal(actionsReviewComplete([{ archived: false, reviewedAt: null }]), false);
  assert.equal(actionsReviewComplete([{ archived: false, reviewedAt: "2026-01-01T00:00:00.000Z" }]), true);
  assert.equal(actionsReviewComplete([{ archived: false, reviewedAt: null, reviewedBy: "owner-1" }]), true);
});

test("archived actions do not count as the review event", () => {
  assert.equal(actionsReviewComplete([{ archived: true, reviewedAt: "2026-01-01T00:00:00.000Z" }]), false);
});
