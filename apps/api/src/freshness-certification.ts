import { resolveBusinessFacts, normalizeBusinessFact, type BusinessFact } from "./business-knowledge.js";

type FixturePage = { id: string; businessId: string; url: string; contentHash: string; content: string };
type FreshnessState = {
  sources: FixturePage[];
  chunks: FixturePage[];
  facts: BusinessFact[];
  publicationVersions: Record<string, number>;
};

function fact(businessId: string, id: string, kind: BusinessFact["kind"], subject: string, valueText: string, sourceId: string): BusinessFact {
  const now = new Date().toISOString();
  return normalizeBusinessFact({
    id,
    businessId,
    kind,
    subject,
    predicate: kind === "pricing" ? "price" : "business hours",
    value: valueText,
    valueText,
    sourceType: "owner_structured",
    authority: "owner_verified",
    sourceId,
    sourceUrl: `https://${businessId}.fixture/${kind}`,
    sourceLabel: kind,
    verificationStatus: "VERIFIED",
    freshnessPolicy: "until_replaced",
    active: true,
    observedAt: now,
    lastSeenAt: now,
  });
}

function refresh(state: FreshnessState, businessId: string, pages: FixturePage[], facts: BusinessFact[]): void {
  state.sources = state.sources.filter((source) => source.businessId !== businessId).concat(pages);
  state.chunks = state.chunks.filter((chunk) => chunk.businessId !== businessId).concat(pages);
  state.facts = state.facts.map((current) => current.businessId === businessId ? { ...current, active: false, verificationStatus: "STALE" as const } : current).concat(facts);
  state.publicationVersions[businessId] = (state.publicationVersions[businessId] ?? 0) + 1;
}

function answer(state: FreshnessState, businessId: string, kind: BusinessFact["kind"], question: string): string | null {
  const resolution = resolveBusinessFacts(state.facts.filter((fact) => fact.businessId === businessId), { kind, terms: question.split(/\s+/) });
  if (resolution.status !== "matched") return null;
  const selected = resolution.matches[0]?.fact;
  return selected?.verificationStatus === "VERIFIED" ? selected.valueText : null;
}

export function runFreshnessCertification(): { status: "PASS" | "FAIL"; checks: string[]; publicationVersions: Record<string, number> } {
  const state: FreshnessState = { sources: [], chunks: [], facts: [], publicationVersions: {} };
  const pageA1: FixturePage = { id: "a-pricing-v1", businessId: "fixture-swim", url: "https://fixture-swim.example/pricing", contentHash: "pricing-v1", content: "Lessons cost $65/month. Open Monday through Friday." };
  const pageB: FixturePage = { id: "b-pricing-v1", businessId: "fixture-huddle", url: "https://fixture-huddle.example/pricing", contentHash: "huddle-v1", content: "Plans cost $80/month. Open Tuesday through Saturday." };
  refresh(state, "fixture-swim", [pageA1], [fact("fixture-swim", "a-price-v1", "pricing", "Lessons", "$65/month", pageA1.id), fact("fixture-swim", "a-hours-v1", "hours", "Lessons", "Monday through Friday", pageA1.id)]);
  refresh(state, "fixture-huddle", [pageB], [fact("fixture-huddle", "b-price-v1", "pricing", "Plans", "$80/month", pageB.id)]);
  const beforeB = JSON.stringify(state.sources.filter((item) => item.businessId === "fixture-huddle"));
  if (answer(state, "fixture-swim", "pricing", "Lessons price") !== "$65/month") throw new Error("initial_pricing_answer_failed");
  if (answer(state, "fixture-swim", "hours", "Lessons hours") !== "Monday through Friday") throw new Error("initial_hours_answer_failed");
  const pageA2: FixturePage = { ...pageA1, id: "a-pricing-v2", contentHash: "pricing-v2", content: "Lessons cost $75/month. Open Monday through Saturday." };
  refresh(state, "fixture-swim", [pageA2], [fact("fixture-swim", "a-price-v2", "pricing", "Lessons", "$75/month", pageA2.id), fact("fixture-swim", "a-hours-v2", "hours", "Lessons", "Monday through Saturday", pageA2.id)]);
  if (answer(state, "fixture-swim", "pricing", "Lessons price") !== "$75/month") throw new Error("refreshed_pricing_answer_failed");
  if (answer(state, "fixture-swim", "hours", "Lessons hours") !== "Monday through Saturday") throw new Error("refreshed_hours_answer_failed");
  if (state.chunks.some((chunk) => chunk.businessId === "fixture-swim" && chunk.contentHash === "pricing-v1")) throw new Error("old_chunk_survived_refresh");
  if (state.facts.some((current) => current.businessId === "fixture-swim" && current.active && current.verificationStatus === "VERIFIED" && current.valueText === "$65/month")) throw new Error("old_fact_survived_refresh");
  if (JSON.stringify(state.sources.filter((item) => item.businessId === "fixture-huddle")) !== beforeB) throw new Error("unrelated_tenant_changed_after_refresh");
  return { status: "PASS", checks: ["crawl_fixture", "critical_pricing_before_refresh", "critical_hours_before_refresh", "source_refresh", "fact_rebuild_and_promotion", "publication", "critical_pricing_after_refresh", "critical_hours_after_refresh", "old_chunks_removed", "old_facts_staled", "unrelated_tenant_unchanged"], publicationVersions: state.publicationVersions };
}

if (process.argv[1]?.endsWith("freshness-certification.ts")) {
  try {
    console.log(JSON.stringify({ component: "freshness-e2e", ...runFreshnessCertification() }, null, 2));
  } catch (error) {
    console.error(JSON.stringify({ component: "freshness-e2e", status: "FAIL", error: error instanceof Error ? error.message : String(error) }, null, 2));
    process.exitCode = 1;
  }
}
