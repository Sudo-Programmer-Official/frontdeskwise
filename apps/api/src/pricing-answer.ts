export type PricingFactLike = {
  sourceId?: string | null;
  subject?: string | null;
  predicate?: string | null;
  valueText?: string | null;
  value?: unknown;
};

export type DeterministicPricingPlan = {
  name: string;
  price: string;
  fact: PricingFactLike;
};

export type DeterministicPricingResult = {
  answer: string;
  plans: DeterministicPricingPlan[];
  startingPrice: string;
  facts: PricingFactLike[];
};

const pricePattern = /([$€£]|USD|EUR|GBP)?\s*([\d,]+(?:\.\d{1,2})?)\s*(?:\/\s*(minute|min|hour|hr|day|week|month|mo|year|yr|user|seat|one[- ]?time)|per\s+(minute|min|hour|hr|day|week|month|mo|year|yr|user|seat|one[- ]?time))?/i;
const genericPlanLabel = /^(?:starting|base|lowest|best|monthly|annual|yearly|subscription|pricing|price|plan|from|fuller|fuller\s+system|complete\s+system|starting\s+price)(?:\s+(?:price|plan|system|tier))?$/i;

function factText(fact: PricingFactLike): string {
  return [fact.subject, fact.predicate, fact.valueText]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .join(" ")
    .trim();
}

function priceFromFact(fact: PricingFactLike): { amount: number; formatted: string } | null {
  const text = factText(fact);
  const structuredType = fact.value && typeof fact.value === "object" && !Array.isArray(fact.value)
    ? (fact.value as Record<string, unknown>).type
    : null;
  if (structuredType === "contact_sales" || /\b(?:contact\s+sales|let(?:'|’)?s\s+talk|custom\s+pricing)\b/i.test(text)) {
    return { amount: Number.POSITIVE_INFINITY, formatted: "Contact sales" };
  }
  const match = pricePattern.exec(text);
  if (!match) return null;
  const amount = Number(match[2].replace(/,/g, ""));
  if (!Number.isFinite(amount)) return null;
  const currency = match[1]?.toUpperCase() === "EUR" ? "€" : match[1]?.toUpperCase() === "GBP" ? "£" : "$";
  const period = match[3] ?? match[4] ?? null;
  const normalizedPeriod = period
    ? /^mo/i.test(period) ? "month" : /^yr/i.test(period) ? "year" : /^one[- ]?time$/i.test(period) ? "one-time" : period.toLowerCase()
    : null;
  const amountText = Number.isInteger(amount) ? String(amount) : amount.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  const allowance = fact.value && typeof fact.value === "object" && !Array.isArray(fact.value)
    ? (fact.value as Record<string, unknown>).allowance
    : null;
  const allowanceText = typeof allowance === "string" && allowance.trim() ? ` · ${allowance.trim()}` : "";
  return { amount, formatted: `${currency}${amountText}${normalizedPeriod ? `/${normalizedPeriod}` : ""}${allowanceText}` };
}

function planNameFromFact(fact: PricingFactLike): string | null {
  const subject = typeof fact.subject === "string" ? fact.subject.trim() : "";
  if (subject && !genericPlanLabel.test(subject)) return subject;

  const valueText = typeof fact.valueText === "string" ? fact.valueText.trim() : "";
  const labeledValue = /^(.*?)\s*(?:—|–|-|:)\s*(?:[$€£]|USD|EUR|GBP)\s*[\d,]+/i.exec(valueText)?.[1]?.trim();
  return labeledValue && !genericPlanLabel.test(labeledValue) ? labeledValue : null;
}

function uniquePlans(plans: DeterministicPricingPlan[]): DeterministicPricingPlan[] {
  const seen = new Set<string>();
  return plans.filter((plan) => {
    const key = `${plan.name.toLowerCase()}|${plan.price.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function joinPlans(plans: DeterministicPricingPlan[]): string {
  const rendered = plans.map((plan) => `${plan.name} at ${plan.price}`);
  if (rendered.length <= 1) return rendered[0] ?? "";
  if (rendered.length === 2) return rendered.join(" and ");
  return `${rendered.slice(0, -1).join(", ")}, and ${rendered.at(-1)}`;
}

function requestedPricingPeriod(question: string): string | null {
  const value = question.toLowerCase();
  if (/\b(?:hourly|hourly\s+rate|per\s+hour|each\s+hour)\b/.test(value)) return "hour";
  const explicit = /\b(?:per|each)\s+(minute|min|hour|hr|day|week|month|mo|year|yr|user|seat)\b/.exec(value)?.[1]
    ?? /\b(?:minute|minutely|hour|hourly|day|daily|week|weekly|month|monthly|year|yearly|annual|user|seat)\b/.exec(value)?.[1];
  if (!explicit) return null;
  if (/^min/.test(explicit)) return "minute";
  if (/^hr|^hour/.test(explicit)) return "hour";
  if (/^mo|^month/.test(explicit)) return "month";
  if (/^yr|^year|^annual/.test(explicit)) return "year";
  return explicit;
}

/**
 * Render verified pricing facts without allowing raw fact labels to become
 * customer-facing prose. The caller remains responsible for supplying only
 * verified, business-scoped facts.
 */
export function renderDeterministicPricingAnswer(
  businessName: string,
  facts: PricingFactLike[],
  question = "",
): DeterministicPricingResult | null {
  const pricedFacts = facts
    .map((fact) => ({ fact, price: priceFromFact(fact), name: planNameFromFact(fact) }))
    .filter((item): item is { fact: PricingFactLike; price: { amount: number; formatted: string }; name: string | null } => Boolean(item.price));
  if (!pricedFacts.length) return null;

  const plans = uniquePlans(
    pricedFacts
      .filter((item): item is typeof item & { name: string } => Boolean(item.name))
      .map((item) => ({ name: item.name, price: item.price.formatted, fact: item.fact }))
      .sort((left, right) => {
        const leftAmount = priceFromFact(left.fact)?.amount ?? Number.POSITIVE_INFINITY;
        const rightAmount = priceFromFact(right.fact)?.amount ?? Number.POSITIVE_INFINITY;
        return leftAmount - rightAmount;
      }),
  );
  const lowest = [...pricedFacts].sort((left, right) => left.price.amount - right.price.amount)[0];
  if (!lowest) return null;

  const requestedPlan = plans.find((plan) => plan.name.length > 1 && question.toLowerCase().includes(plan.name.toLowerCase()));
  const requestedPeriod = requestedPricingPeriod(question);
  const periodPlans = requestedPeriod
    ? plans.filter((plan) => new RegExp(`/(?:${requestedPeriod})\\b`, "i").test(plan.price))
    : [];
  const requestedPeriodPlan = periodPlans.length === 1 ? periodPlans[0] : null;
  const asksForLowest = /\b(?:cheapest|lowest(?:-priced)?|least expensive|most affordable)\b/i.test(question);
  const asksIfFreeForever = /\b(?:free\s+forever|always\s+free|permanently\s+free|free\s+for\s+good|stay\s+free)\b/i.test(question);
  const freePlan = plans.find((plan) => /^free$/i.test(plan.name))
    ?? plans.find((plan) => /^[$€£]0(?:\b|\s)/i.test(plan.price) && /\bfree\b/i.test(plan.price));
  const freeForeverAnswer = asksIfFreeForever && freePlan && plans.length > 1
    ? `No. ${businessName} has ${plans.length === 3 ? "three" : plans.length} plans: ${joinPlans(plans)}.`
    : null;
  const answer = freeForeverAnswer
    ? freeForeverAnswer
    : requestedPlan
      ? `${requestedPlan.name} costs ${requestedPlan.price}.`
      : requestedPeriodPlan
        ? `The ${requestedPeriodPlan.name} plan is ${requestedPeriodPlan.price}.`
        : plans.length >= 2 && !asksForLowest
          ? `${businessName} has ${plans.length === 3 ? "three" : plans.length} plans: ${joinPlans(plans)}.`
          : `${businessName} starts at ${lowest.price.formatted}.`;

  return {
    answer,
    plans,
    startingPrice: lowest.price.formatted,
    facts: pricedFacts.map((item) => item.fact),
  };
}
