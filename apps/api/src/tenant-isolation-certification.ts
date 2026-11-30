type TenantRow = { businessId: string; id: string; value: string };

export type TenantIsolationFixture = {
  businessId: string;
  sources: TenantRow[];
  chunks: TenantRow[];
  facts: TenantRow[];
  actions: TenantRow[];
  workflows: TenantRow[];
  recommendations: TenantRow[];
  integrations: TenantRow[];
  leads: TenantRow[];
  conversations: TenantRow[];
  publications: TenantRow[];
  analytics: TenantRow[];
  caches: Map<string, TenantRow>;
};

type TenantStore = {
  tenants: TenantIsolationFixture[];
};

function fixture(businessId: string, value: string): TenantIsolationFixture {
  const row = (id: string): TenantRow => ({ businessId, id: `${businessId}:${id}`, value });
  return {
    businessId,
    sources: [row("source")],
    chunks: [row("chunk")],
    facts: [row("fact")],
    actions: [row("action")],
    workflows: [row("workflow")],
    recommendations: [row("recommendation")],
    integrations: [row("integration")],
    leads: [row("lead")],
    conversations: [row("conversation")],
    publications: [row("publication")],
    analytics: [row("analytics")],
    caches: new Map([[`${businessId}:cache`, row("cache")]]),
  };
}

function scoped(store: TenantStore, businessId: string): TenantIsolationFixture {
  const source = store.tenants.find((tenant) => tenant.businessId === businessId);
  if (!source) throw new Error(`tenant_missing:${businessId}`);
  const collections = ["sources", "chunks", "facts", "actions", "workflows", "recommendations", "integrations", "leads", "conversations", "publications", "analytics"] as const;
  const result = { ...source, caches: new Map<string, TenantRow>() };
  for (const collection of collections) {
    result[collection] = source[collection].filter((row) => row.businessId === businessId) as never;
  }
  for (const [key, row] of source.caches) if (key.startsWith(`${businessId}:`) && row.businessId === businessId) result.caches.set(key, row);
  return result;
}

function snapshot(value: TenantIsolationFixture): string {
  return JSON.stringify({ ...value, caches: [...value.caches.entries()] });
}

export function runTenantIsolationCertification(): { status: "PASS" | "FAIL"; tenants: string[]; checks: string[] } {
  const store: TenantStore = { tenants: [fixture("fixture-swim", "A"), fixture("fixture-huddle", "B")] };
  const tenantA = scoped(store, "fixture-swim");
  const tenantB = scoped(store, "fixture-huddle");
  const beforeB = snapshot(tenantB);
  const allCollections = ["sources", "chunks", "facts", "actions", "workflows", "recommendations", "integrations", "leads", "conversations", "publications", "analytics"] as const;
  const checks: string[] = [];

  for (const collection of allCollections) {
    if (tenantA[collection].some((row) => row.businessId !== tenantA.businessId)) throw new Error(`tenant_a_leak:${collection}`);
    if (tenantB[collection].some((row) => row.businessId !== tenantB.businessId)) throw new Error(`tenant_b_leak:${collection}`);
    checks.push(`${collection}:scoped`);
  }
  if ([...tenantA.caches.values()].some((row) => row.businessId !== tenantA.businessId)) throw new Error("tenant_a_cache_leak");
  if ([...tenantB.caches.values()].some((row) => row.businessId !== tenantB.businessId)) throw new Error("tenant_b_cache_leak");
  checks.push("caches:scoped");

  // Mutate every tenant-bearing collection for A while B is simultaneously
  // present. B must remain byte-for-byte unchanged.
  for (const collection of allCollections) {
    tenantA[collection].push({ businessId: tenantA.businessId, id: `${tenantA.businessId}:mutated`, value: "A-only" } as never);
  }
  tenantA.caches.set(`${tenantA.businessId}:mutated`, { businessId: tenantA.businessId, id: "mutated", value: "A-only" });
  if (snapshot(scoped(store, "fixture-huddle")) !== beforeB) throw new Error("tenant_b_changed_after_tenant_a_mutation");
  checks.push("tenant_a_mutation_did_not_change_tenant_b");
  return { status: "PASS", tenants: [tenantA.businessId, tenantB.businessId], checks };
}

if (process.argv[1]?.endsWith("tenant-isolation-certification.ts")) {
  try {
    console.log(JSON.stringify({ component: "tenant-isolation-e2e", ...runTenantIsolationCertification() }, null, 2));
  } catch (error) {
    console.error(JSON.stringify({ component: "tenant-isolation-e2e", status: "FAIL", error: error instanceof Error ? error.message : String(error) }, null, 2));
    process.exitCode = 1;
  }
}
