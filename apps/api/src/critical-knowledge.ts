import type { ActionFlow } from "./action-flows.js";
import type { BusinessFact } from "./business-knowledge.js";

export type CriticalKnowledgeStatus = "verified" | "detected_unverified" | "missing";

export type CriticalKnowledgeCheck = {
  key: "product" | "pricing" | "free_trial" | "capabilities" | "platforms" | "primary_cta" | "contact";
  label: string;
  status: CriticalKnowledgeStatus;
  detail: string;
};

export type CriticalKnowledgeSummary = {
  applicable: boolean;
  category: "software" | "general";
  needsAttention: boolean;
  checks: CriticalKnowledgeCheck[];
  missing: string[];
  detectedUnverified: string[];
};

function normalized(value: unknown): string {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9$./+-]+/g, " ").replace(/\s+/g, " ").trim();
}

function factText(fact: BusinessFact): string {
  return normalized(`${fact.kind} ${fact.subject} ${fact.predicate} ${fact.valueText}`);
}

function activeFacts(facts: BusinessFact[]): BusinessFact[] {
  return facts.filter((fact) => fact.active && fact.verificationStatus !== "STALE" && fact.verificationStatus !== "CONFLICTED");
}

function verifiedFact(facts: BusinessFact[], predicate: RegExp, kinds?: string[]): boolean {
  return facts.some((fact) => fact.verificationStatus === "VERIFIED"
    && (kinds ? kinds.includes(fact.kind) : true)
    && predicate.test(factText(fact))
    && ["owner_verified", "owner_knowledge", "system_of_record", "live_system"].includes(fact.authority));
}

function detectedFact(facts: BusinessFact[], predicate: RegExp, kinds?: string[]): boolean {
  return facts.some((fact) => (kinds ? kinds.includes(fact.kind) : true) && predicate.test(factText(fact)));
}

function check(
  key: CriticalKnowledgeCheck["key"],
  label: string,
  verified: boolean,
  detected: boolean,
  verifiedDetail: string,
  detectedDetail: string,
  missingDetail: string,
): CriticalKnowledgeCheck {
  return verified
    ? { key, label, status: "verified", detail: verifiedDetail }
    : detected
      ? { key, label, status: "detected_unverified", detail: detectedDetail }
      : { key, label, status: "missing", detail: missingDetail };
}

/**
 * A crawl proves that content was read; it does not prove that high-risk
 * product facts are trustworthy. Software businesses get an explicit set of
 * checks so pricing and conversion claims cannot silently inherit crawl
 * success as verification.
 */
export function criticalKnowledgeForBusiness(input: {
  businessName: string;
  businessType?: string | null;
  content: string;
  facts: BusinessFact[];
  actions: ActionFlow[];
}): CriticalKnowledgeSummary {
  const corpus = normalized(`${input.businessName} ${input.businessType ?? ""} ${input.content}`);
  const applicable = /\b(saas|software|platform|application|app|ai|copilot|workspace|subscription|productivity)\b/.test(corpus);
  if (!applicable) {
    return { applicable: false, category: "general", needsAttention: false, checks: [], missing: [], detectedUnverified: [] };
  }

  const facts = activeFacts(input.facts);
  const actionText = input.actions.map((action) => normalized(`${action.name} ${action.description} ${action.sourceLabel ?? ""} ${action.destination?.url ?? ""}`)).join(" ");
  const ctaAction = input.actions.some((action) => action.enabled
    && (action.actionType === "request_demo" || action.key === "request_demo" || action.key === "open_link")
    && Boolean(action.destination?.url || action.completion.linkUrl));
  const detectedCta = /\b(demo|trial|try|start|use|join|explore)\b/.test(actionText) || ctaAction;

  const checks: CriticalKnowledgeCheck[] = [
    check("product", "Product and value proposition",
      verifiedFact(facts, /\b(product|service|platform|software|application|copilot|workspace)\b/, ["identity", "service"]),
      /\b(software|platform|application|app|ai|copilot|workspace|product|automate|automation)\b/.test(corpus),
      "Product positioning is owner-verified.", "Product positioning was detected in website content but needs review.", "Add the product name and a concise value proposition."),
    check("pricing", "Pricing",
      verifiedFact(facts, /./, ["pricing"]),
      detectedFact(facts, /./, ["pricing"]) || /\b(price|pricing|cost|plan|plans|subscription|month|year)\b/.test(corpus),
      "Pricing is verified from a structured source.", "Pricing information detected but could not be verified.", "Add or verify the pricing page and plan amounts."),
    check("free_trial", "Free trial or plan",
      verifiedFact(facts, /\b(free|trial|no cost|14 day|30 day)\b/, ["service", "policy", "custom", "pricing"]),
      /\b(free|trial|no cost|14 day|30 day)\b/.test(corpus) || /\b(free|trial)\b/.test(actionText),
      "Free-trial or free-plan terms are verified.", "Free-trial or free-plan terms were detected but need review.", "State whether a free trial or free plan exists."),
    check("capabilities", "Major capabilities",
      verifiedFact(facts, /\b(feature|capabilit|integrat|automate|workflow|analytics|reminder|booking)\b/, ["service", "custom"]),
      /\b(feature|capabilit|integrat|automate|workflow|analytics|reminder|booking)\b/.test(corpus),
      "Core capabilities are verified.", "Capabilities were detected but need review.", "Add the three to five capabilities customers should know."),
    check("platforms", "Supported platforms",
      verifiedFact(facts, /\b(platform|browser|ios|android|windows|mac|integrat|api)\b/, ["service", "custom", "policy"]),
      /\b(platform|browser|ios|android|windows|mac|integrat|api)\b/.test(corpus),
      "Supported platforms are verified.", "Platform or integration support was detected but needs review.", "List supported platforms, devices, or integrations."),
    check("primary_cta", "Primary conversion CTA",
      ctaAction && input.actions.some((action) => action.origin !== "discovered" && action.enabled && (action.actionType === "request_demo" || action.key === "request_demo" || action.key === "open_link")),
      detectedCta,
      "A verified primary CTA is ready.", "A likely CTA was detected but still needs approval.", "Approve a primary demo, trial, or start action."),
    check("contact", "Contact or support path",
      verifiedFact(facts, /\b(contact|support|email|phone|help|sales)\b/, ["contact", "policy"]),
      detectedFact(facts, /\b(contact|support|email|phone|help|sales)\b/, ["contact", "policy"]) || /\b(contact|support|email|phone|help|sales)\b/.test(corpus),
      "A contact or support path is verified.", "A contact or support path was detected but needs review.", "Add a verified contact or support path."),
  ];
  const missing = checks.filter((item) => item.status === "missing").map((item) => item.label);
  const detectedUnverified = checks.filter((item) => item.status === "detected_unverified").map((item) => item.label);
  return { applicable: true, category: "software", needsAttention: checks.some((item) => item.status !== "verified"), checks, missing, detectedUnverified };
}
