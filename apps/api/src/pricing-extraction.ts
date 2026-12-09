import type { BusinessFactValue } from "./business-knowledge.js";

export type PricingExtractionSource = {
  id: string;
  url: string;
  title: string;
  pageType: string;
  contentType?: string;
  contentHash?: string | null;
  lastCrawledAt?: string | null;
};

export type PricingSourceTrust = "first_party_pricing" | "first_party_product" | "owner_document" | "comparison" | "affiliate" | "other";

export const canonicalPricingSourceTrust = new Set<PricingSourceTrust>(["first_party_pricing", "first_party_product", "owner_document"]);

export function pricingSourceTrust(source: Pick<PricingExtractionSource, "url" | "title" | "pageType" | "contentType">, businessWebsiteUrl: string): PricingSourceTrust {
  const sourceText = `${source.url} ${source.title} ${source.pageType}`.toLowerCase();
  if (source.contentType === "document" || source.pageType.toLowerCase() === "document" || source.url.toLowerCase().startsWith("document:")) return "owner_document";
  if (/(?:affiliate|referral|commission|partner)/i.test(sourceText)) return "affiliate";
  if (/(?:alternative|comparison|compare|versus|\bvs\b|competitor|why[\s-]?we[\s-]?win)/i.test(sourceText)) return "comparison";
  let sourceUrl: URL;
  let businessUrl: URL;
  try {
    sourceUrl = new URL(source.url);
    businessUrl = new URL(businessWebsiteUrl);
  } catch {
    return "other";
  }
  const sourceHost = sourceUrl.hostname.replace(/^www\./i, "").toLowerCase();
  const businessHost = businessUrl.hostname.replace(/^www\./i, "").toLowerCase();
  if (!sourceHost || sourceHost !== businessHost) return "other";
  const pathname = sourceUrl.pathname.replace(/\/+$/, "").toLowerCase() || "/";
  if (["pricing", "plans", "tiers"].includes(source.pageType.toLowerCase()) || /^\/(?:pricing|prices?|plans?|tiers?)(?:\/|$)/.test(pathname)) return "first_party_pricing";
  if (pathname === "/"
    || ["homepage", "product", "service", "signup"].includes(source.pageType.toLowerCase())
    || /^\/(?:features?|products?|how[-_ ]?it[-_ ]?works|signup|sign[-_]?up|register|onboarding)(?:\/|$)/.test(pathname)) {
    return "first_party_product";
  }
  return "other";
}

export type PricingExtractionChunk = {
  sourceId: string;
  content: string;
  metadata?: Record<string, unknown>;
};

export type WebsitePricingCandidate = {
  kind: "pricing";
  subject: string;
  predicate: "plan price";
  value: BusinessFactValue;
  valueText: string;
  sourceId: string;
  sourceUrl: string;
  sourceLabel: string;
  sourceHash: string | null;
  observedAt: string;
  confidence: number;
};

type PriceMatch = {
  currency: string;
  amount: number;
  period: PricingPeriod | null;
  index: number;
  length: number;
};

type PricingPeriod = "minute" | "hour" | "day" | "week" | "month" | "year" | "user" | "seat" | "one_time";

const genericHeadings = new Set([
  "pricing",
  "price",
  "plans",
  "plan",
  "packages",
  "package",
  "tiers",
  "tier",
  "options",
  "option",
  "features",
  "services",
]);

const noiseWords = new Set([
  "a",
  "an",
  "and",
  "at",
  "best",
  "from",
  "is",
  "just",
  "monthly",
  "month",
  "most",
  "only",
  "our",
  "per",
  "plan",
  "plans",
  "popular",
  "price",
  "pricing",
  "starting",
  "starts",
  "start",
  "the",
  "tier",
  "tiers",
  "package",
  "packages",
  "option",
  "options",
  "cost",
  "costs",
]);

function normalized(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

function cleanPlanName(value: string): string | null {
  const words = value
    .replace(/[|:–—-]+/g, " ")
    .split(/\s+/)
    .map((word) => word.replace(/[^A-Za-z0-9&+]/g, ""))
    .filter(Boolean)
    .filter((word) => !noiseWords.has(word.toLowerCase()));
  if (!words.length) return null;
  const candidate = words.slice(-3).join(" ").trim();
  if (!candidate || genericHeadings.has(normalized(candidate))) return null;
  return candidate;
}

function normalizePeriod(value: string): PricingPeriod | null {
  const normalizedValue = value.toLowerCase().replace(/\s+/g, "-");
  if (/^(?:minute|min|minutes)$/.test(normalizedValue)) return "minute";
  if (/^(?:hour|hr|hours)$/.test(normalizedValue)) return "hour";
  if (/^(?:day|days)$/.test(normalizedValue)) return "day";
  if (/^(?:week|weeks)$/.test(normalizedValue)) return "week";
  if (/^(?:month|mo|monthly|months)$/.test(normalizedValue)) return "month";
  if (/^(?:year|yr|annual|annually|years)$/.test(normalizedValue)) return "year";
  if (/^(?:user|users)$/.test(normalizedValue)) return "user";
  if (/^(?:seat|seats)$/.test(normalizedValue)) return "seat";
  if (/^one-time$/.test(normalizedValue)) return "one_time";
  return null;
}

function priceMatches(text: string): PriceMatch[] {
  const matches: PriceMatch[] = [];
  const pattern = /([$€£])\s*(\d{1,5}(?:[,.]\d{3})*(?:\.\d{1,2})?)\s*(?:\/\s*(minute|min|hour|hr|day|week|month|mo|monthly|year|yr|annual|annually|user|seat|one[- ]?time)|per\s+(minute|min|hour|hr|day|week|month|mo|monthly|year|yr|annual|annually|user|seat|one[- ]?time)|\b(monthly|annual|annually)\b)?/gi;
  for (const match of text.matchAll(pattern)) {
    const amount = Number(match[2].replace(/,/g, ""));
    if (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000 || match.index === undefined) continue;
    const matchedPeriod = match[3] ?? match[4] ?? match[5] ?? null;
    const period = matchedPeriod ? normalizePeriod(matchedPeriod) : null;
    matches.push({ currency: match[1], amount, period, index: match.index, length: match[0].length });
  }
  return matches;
}

function headingCandidate(chunk: PricingExtractionChunk): string | null {
  const headingPath = chunk.metadata?.headingPath;
  if (!Array.isArray(headingPath)) return null;
  for (let index = headingPath.length - 1; index >= 0; index -= 1) {
    const heading = typeof headingPath[index] === "string" ? headingPath[index].trim() : "";
    const candidate = cleanPlanName(heading);
    if (candidate) return candidate;
  }
  return null;
}

function planNameBeforeIndex(text: string, index: number, chunk: PricingExtractionChunk): string | null {
  const before = text.slice(Math.max(0, index - 180), index);
  const segments = before.split(/[.!?;|\n]+/).map((segment) => segment.trim()).filter(Boolean);
  const segment = segments.at(-1) ?? before;
  const marked = /(?:plan|tier|package|option)s?\b\s*(?:is|:|[-–—])?\s*([A-Za-z][A-Za-z0-9&+ -]{1,42})$/i.exec(segment)?.[1];
  const capitalizedTail = /\b([A-Z][A-Za-z0-9&+]*(?:\s+[A-Z][A-Za-z0-9&+]*(?:\s+[A-Z][A-Za-z0-9&+]*)?)?)$/.exec(segment)?.[1];
  const heading = headingCandidate(chunk);
  const planLabelPattern = /\b(?:free|standard|enterprise|starter|basic|premium|professional|pro|team|business|core|growth|complete|plus)\s*$/i;
  const explicitPlan = planLabelPattern.exec(segment)?.[0]
    ?? [...segments].reverse().map((candidate) => planLabelPattern.exec(candidate)?.[0]).find(Boolean);
  const direct = cleanPlanName(marked ?? explicitPlan ?? capitalizedTail ?? segment);
  if (marked && direct) return direct;
  if (explicitPlan && direct) return direct;
  if (heading) return heading;
  // Do not turn marketing prose such as “See how it works From $65/month”
  // into a fake plan name. A price without a recoverable card heading is
  // still useful evidence, but it is explicitly represented as a starting
  // price below.
  if (/\b(?:from|starting|starts|start)\s*(?:at)?\s*$/i.test(segment)) return null;
  if (direct && /^[A-Z][A-Za-z0-9&+]*(?:\s+[A-Z][A-Za-z0-9&+]*){0,2}$/.test(direct)) return direct;
  return null;
}

function planNameBefore(text: string, price: PriceMatch, chunk: PricingExtractionChunk): string | null {
  return planNameBeforeIndex(text, price.index, chunk);
}

function allowanceAfterPrice(text: string, price: PriceMatch): string | null {
  const after = text.slice(price.index + price.length, Math.min(text.length, price.index + price.length + 180));
  const match = /\b(?:(free)\s+)?(\d[\d,]*(?:\.\d+)?)\s+(?:(free)\s+)?(minutes?|mins?|hours?|days?|weeks?|months?|users?|seats?)\s+per\s+(minute|min|hour|day|week|month|year|user|seat)\b/i.exec(after);
  if (!match) return null;
  const unit = match[4].toLowerCase().startsWith("min") ? "minutes" : match[4].toLowerCase().replace(/s$/, "") + "s";
  const period = match[5].toLowerCase().startsWith("min") ? "minute" : match[5].toLowerCase();
  return `${match[2]}${match[1] || match[3] ? " free" : ""} ${unit} per ${period}`;
}

function valueText(price: PriceMatch, allowance?: string | null): string {
  const amount = Number.isInteger(price.amount) ? String(price.amount) : price.amount.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  const period = price.period === "one_time" ? "one-time" : price.period;
  return `${price.currency}${amount}${period ? `/${period}` : ""}${allowance ? ` · ${allowance}` : ""}`;
}

function contactSalesMatches(text: string): Array<{ index: number; length: number }> {
  const matches: Array<{ index: number; length: number }> = [];
  const pattern = /\b(?:contact\s+(?:sales|us|our\s+team)|let(?:'|’)?s\s+talk|talk\s+to\s+sales|custom\s+pricing|call\s+for\s+pricing)\b/gi;
  for (const match of text.matchAll(pattern)) {
    if (match.index !== undefined) matches.push({ index: match.index, length: match[0].length });
  }
  return matches;
}

function sourceLooksLikePricing(source: PricingExtractionSource, content: string): boolean {
  const sourceText = `${source.url} ${source.title} ${content}`;
  if (source.pageType.toLowerCase() === "pricing"
    || /\b(?:pricing|prices?|cost|rates?|fees?|plans?|tiers?|subscriptions?)\b/i.test(sourceText)) return true;
  // A homepage often exposes pricing cards without calling the section
  // “Pricing”. Require both a currency amount and a deterministic pricing
  // structure signal before treating it as pricing evidence.
  return priceMatches(content).length > 0
    && /\b(?:from|starting|starts|start)\s*(?:at)?\s*[$€£]|\b(?:core|growth|complete|starter|basic|standard|premium|pro|enterprise|solo|team)\b/i.test(sourceText);
}

function fallbackPlanName(text: string, price: PriceMatch): string | null {
  const before = text.slice(Math.max(0, price.index - 100), price.index);
  return /\b(?:from|starting|starts|start)\s*(?:at)?\s*$/i.test(before.trim()) ? "Starting price" : null;
}

/**
 * Extracts deterministic pricing candidates from crawled website chunks.
 * These are still website evidence; the caller decides whether the business
 * has verified ownership and may promote the candidates to owner_verified.
 */
export function extractWebsitePricingCandidates(input: {
  sources: PricingExtractionSource[];
  chunks: PricingExtractionChunk[];
  observedAt?: string;
}): WebsitePricingCandidate[] {
  const sources = new Map(input.sources.map((source) => [source.id, source]));
  const candidates: WebsitePricingCandidate[] = [];
  const seen = new Set<string>();
  const seenPrices = new Set<string>();

  // Crawlers commonly split a pricing card into several chunks: one chunk
  // contains the heading, another the amount, and another the allowance or
  // CTA. Extract a source-level view first so those boundaries stay visible
  // to the deterministic parser instead of collapsing the page to `$0`.
  const chunksBySource = new Map<string, PricingExtractionChunk[]>();
  for (const chunk of input.chunks) {
    const sourceChunks = chunksBySource.get(chunk.sourceId) ?? [];
    sourceChunks.push(chunk);
    chunksBySource.set(chunk.sourceId, sourceChunks);
  }
  const sourceAggregates = [...chunksBySource.entries()]
    .map(([sourceId, chunks]) => {
      if (chunks.length < 2) return null;
      const source = sources.get(sourceId);
      if (!source) return null;
      const content = chunks.map((chunk) => chunk.content.trim()).filter(Boolean).join("\n");
      return content && sourceLooksLikePricing(source, content)
        ? { sourceId, content } satisfies PricingExtractionChunk
        : null;
    })
    .filter((chunk): chunk is PricingExtractionChunk => Boolean(chunk));

  for (const chunk of [...sourceAggregates, ...input.chunks]) {
    const source = sources.get(chunk.sourceId);
    if (!source) continue;
    // Keep line boundaries because the crawler may put a card heading in one
    // chunk and its amount/CTA in the next. They are plan boundaries, not
    // disposable whitespace.
    const content = chunk.content.replace(/[ \t\r\f]+/g, " ").replace(/\n{2,}/g, "\n").trim();
    if (!content || !sourceLooksLikePricing(source, content)) continue;
    for (const price of priceMatches(content)) {
      const subject = planNameBefore(content, price, chunk) ?? fallbackPlanName(content, price);
      if (!subject) continue;
      const priceKey = `${chunk.sourceId}|${price.currency}|${price.amount}|${price.period ?? ""}`;
      // Prefer the source-level candidate, which has the most context (for
      // example the Free allowance), over a later isolated duplicate chunk.
      if (seenPrices.has(priceKey)) continue;
      seenPrices.add(priceKey);
      // business_facts permits one active website fact per source/kind/subject/
      // predicate. Keep extraction aligned with that invariant when a page
      // repeats a plan heading around multiple price tokens (for example a
      // responsive pricing card rendered twice in the HTML).
      const key = `${chunk.sourceId}|${normalized(subject)}|plan price`;
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push({
        kind: "pricing",
        subject,
        predicate: "plan price",
        value: {
          plan: subject,
          amount: price.amount,
          currency: price.currency,
          ...(price.period ? { billingPeriod: price.period } : {}),
          ...(allowanceAfterPrice(content, price) ? { allowance: allowanceAfterPrice(content, price) } : {}),
        },
        valueText: valueText(price, allowanceAfterPrice(content, price)),
        sourceId: chunk.sourceId,
        sourceUrl: source.url,
        sourceLabel: source.title || source.url,
        sourceHash: source.contentHash ?? null,
        observedAt: input.observedAt ?? source.lastCrawledAt ?? new Date().toISOString(),
        confidence: 0.94,
      });
    }
    for (const contactSales of contactSalesMatches(content)) {
      const subject = planNameBeforeIndex(content, contactSales.index, chunk);
      if (!subject) continue;
      const key = `${chunk.sourceId}|${normalized(subject)}|plan price`;
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push({
        kind: "pricing",
        subject,
        predicate: "plan price",
        value: { plan: subject, type: "contact_sales" },
        valueText: "Contact sales",
        sourceId: chunk.sourceId,
        sourceUrl: source.url,
        sourceLabel: source.title || source.url,
        sourceHash: source.contentHash ?? null,
        observedAt: input.observedAt ?? source.lastCrawledAt ?? new Date().toISOString(),
        confidence: 0.94,
      });
    }
  }

  return candidates;
}
