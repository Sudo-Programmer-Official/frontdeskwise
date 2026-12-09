import assert from "node:assert/strict";
import test from "node:test";
import { canonicalPricingSourceTrust, extractWebsitePricingCandidates, pricingSourceTrust } from "../src/pricing-extraction.js";

test("pricing source trust keeps first-party pricing canonical and comparison pages evidence-only", () => {
  const website = "https://huddlemate.ai";
  assert.equal(pricingSourceTrust({ url: "https://huddlemate.ai/pricing", title: "HuddleMate Pricing", pageType: "pricing" }, website), "first_party_pricing");
  assert.equal(pricingSourceTrust({ url: "https://huddlemate.ai/features", title: "HuddleMate Features", pageType: "product" }, website), "first_party_product");
  assert.equal(pricingSourceTrust({ url: "https://huddlemate.ai/parakeet-ai-alternative", title: "HuddleMate vs Parakeet AI", pageType: "pricing" }, website), "comparison");
  assert.equal(pricingSourceTrust({ url: "https://huddlemate.ai/affiliate", title: "HuddleMate Affiliate Program", pageType: "service" }, website), "affiliate");
  assert.equal(pricingSourceTrust({ url: "https://docs.example.com/pricing.pdf", title: "Uploaded pricing", pageType: "document", contentType: "document" }, website), "owner_document");
  assert.equal(canonicalPricingSourceTrust.has("comparison"), false);
  assert.equal(canonicalPricingSourceTrust.has("first_party_pricing"), true);
});

test("extracts plan prices from crawled pricing chunks", () => {
  const candidates = extractWebsitePricingCandidates({
    sources: [{
      id: "pricing-source",
      url: "https://salonflow.studio/pricing",
      title: "SalonFlow pricing",
      pageType: "pricing",
      lastCrawledAt: "2026-11-22T12:00:00.000Z",
    }],
    chunks: [{
      sourceId: "pricing-source",
      content: "Pricing Core $65/mo Online booking and reminders Growth $99/mo More automation and Complete $129/mo Everything included",
      metadata: { headingPath: ["Pricing"] },
    }],
  });

  assert.deepEqual(candidates.map((candidate) => [candidate.subject, candidate.valueText]), [
    ["Core", "$65/month"],
    ["Growth", "$99/month"],
    ["Complete", "$129/month"],
  ]);
  assert.deepEqual(candidates[0]?.value, { plan: "Core", amount: 65, currency: "$", billingPeriod: "month" });
  assert.equal(candidates.every((candidate) => candidate.sourceId === "pricing-source"), true);
  assert.equal(candidates.every((candidate) => candidate.sourceUrl === "https://salonflow.studio/pricing"), true);
});

test("does not treat unrelated website numbers as pricing facts", () => {
  const candidates = extractWebsitePricingCandidates({
    sources: [{ id: "home", url: "https://salonflow.studio/", title: "SalonFlow", pageType: "service" }],
    chunks: [{ sourceId: "home", content: "We opened in 2026 and serve 65 local salons.", metadata: { pageType: "service" } }],
  });

  assert.deepEqual(candidates, []);
});

test("extracts homepage pricing cards when the page is not named pricing", () => {
  const candidates = extractWebsitePricingCandidates({
    sources: [{
      id: "salon-home",
      url: "https://salonflow.studio/",
      title: "Salon Management Software for More Bookings | SalonFlow",
      pageType: "service",
      contentHash: "homepage-v1",
    }],
    chunks: [{
      sourceId: "salon-home",
      content: "Plans Core $65/mo Growth $99/mo Complete $129/mo",
      metadata: { headingPath: ["Plans"] },
    }],
  });

  assert.deepEqual(candidates.map((candidate) => [candidate.subject, candidate.valueText, candidate.sourceHash]), [
    ["Core", "$65/month", "homepage-v1"],
    ["Growth", "$99/month", "homepage-v1"],
    ["Complete", "$129/month", "homepage-v1"],
  ]);
});

test("promotes an unlabeled homepage starting price without inventing a plan", () => {
  const candidates = extractWebsitePricingCandidates({
    sources: [{
      id: "salon-home",
      url: "https://salonflow.studio/",
      title: "Salon Management Software for More Bookings | SalonFlow",
      pageType: "service",
    }],
    chunks: [{ sourceId: "salon-home", content: "Try the demo. From $65/month. Setup included." }],
  });

  assert.deepEqual(candidates.map((candidate) => [candidate.subject, candidate.valueText]), [["Starting price", "$65/month"]]);
});

test("keeps repeated pricing markup within one active source key", () => {
  const candidates = extractWebsitePricingCandidates({
    sources: [{ id: "banner", url: "https://example.com/pricing", title: "Business Your Banner", pageType: "pricing" }],
    chunks: [{
      sourceId: "banner",
      content: "Business Your Banner $65/month Business Your Banner $95/month",
    }],
  });

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0]?.subject, "Business Your Banner");
  assert.equal(candidates[0]?.valueText, "$65/month");
});

test("HuddleMate pricing cards promote zero, usage-based, and contact-sales facts", () => {
  const candidates = extractWebsitePricingCandidates({
    sources: [{
      id: "huddlemate-pricing",
      url: "https://app.huddlemate.ai/pricing",
      title: "HuddleMate Pricing",
      pageType: "pricing",
      contentHash: "huddlemate-pricing-v1",
      lastCrawledAt: "2026-12-06T12:00:00.000Z",
    }],
    chunks: [{
      sourceId: "huddlemate-pricing",
      content: "Pricing Free $0 5 free minutes per hour Standard $9.99 per hour Enterprise Let's Talk",
      metadata: { headingPath: ["Pricing"] },
    }],
  });

  assert.deepEqual(candidates.map((candidate) => [candidate.subject, candidate.valueText]), [
    ["Free", "$0 · 5 free minutes per hour"],
    ["Standard", "$9.99/hour"],
    ["Enterprise", "Contact sales"],
  ]);
  assert.deepEqual(candidates.map((candidate) => candidate.value), [
    { plan: "Free", amount: 0, currency: "$", allowance: "5 free minutes per hour" },
    { plan: "Standard", amount: 9.99, currency: "$", billingPeriod: "hour" },
    { plan: "Enterprise", type: "contact_sales" },
  ]);
  assert.equal(candidates.every((candidate) => candidate.sourceUrl === "https://app.huddlemate.ai/pricing"), true);
  assert.equal(candidates.every((candidate) => candidate.sourceHash === "huddlemate-pricing-v1"), true);
  assert.equal(candidates.every((candidate) => candidate.observedAt === "2026-12-06T12:00:00.000Z"), true);
});

test("reassembles split HuddleMate pricing cards before extracting values", () => {
  const candidates = extractWebsitePricingCandidates({
    sources: [{
      id: "huddlemate-split-pricing",
      url: "https://huddlemate.ai/pricing",
      title: "HuddleMate Pricing",
      pageType: "pricing",
    }],
    chunks: [
      "Simple Usage Pricing Pay only for active assist minutes.",
      "Simple Usage Pricing Free",
      "Simple Usage Pricing $0",
      "Simple Usage Pricing Free 5 Min Per Hour",
      "Standard $9.99 Per Hour",
      "Enterprise Let’s Talk",
    ].map((content) => ({ sourceId: "huddlemate-split-pricing", content, metadata: { headingPath: ["Simple Usage Pricing"] } })),
  });

  assert.deepEqual(candidates.map((candidate) => [candidate.subject, candidate.valueText]), [
    ["Free", "$0 · 5 free minutes per hour"],
    ["Standard", "$9.99/hour"],
    ["Enterprise", "Contact sales"],
  ]);
});
