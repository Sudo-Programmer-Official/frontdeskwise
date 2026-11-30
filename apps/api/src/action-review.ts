import type { ActionFlow } from "./action-flows.js";

/** Configured/default actions are not proof of owner review. */
export function actionHasOwnerReview(action: Pick<ActionFlow, "reviewedAt" | "reviewedBy">): boolean {
  return (typeof action.reviewedAt === "string" && action.reviewedAt.trim().length > 0)
    || (typeof action.reviewedBy === "string" && action.reviewedBy.trim().length > 0);
}

export function actionsReviewComplete(actions: Array<Pick<ActionFlow, "reviewedAt" | "reviewedBy" | "archived">>): boolean {
  return actions.filter((action) => action.archived !== true).some(actionHasOwnerReview);
}
