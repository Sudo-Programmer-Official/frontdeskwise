# Semantic routing audit

Status: local implementation audit, 2026-12-08

The shared semantic interpreter is now the single home for visitor-language
action classification. The action engine still owns action selection,
validation, confirmation, provider capability checks, and execution. The
authoritative conversation route remains deterministic while the semantic
shadow flag is rolled out.

## Classification rule

| Category | Meaning | Treatment |
| --- | --- | --- |
| A. Language rule | Interprets what a visitor meant from wording or paraphrase | Move into `semantic-interpretation.ts`; leave only a compatibility adapter at the old call site until certification passes |
| B. Platform invariant | Protects state, safety, trust, authorization, confirmation, or precedence | Keep deterministic; a model may suggest, but never override it |
| C. Business-specific rule | Encodes one tenant, provider, or workflow instead of a reusable platform concept | Replace with workflow/action metadata or a tenant-scoped configuration |
| D. Legacy/duplicate | Repeats another classifier or has no independent policy value | Delete after shadow comparison and certification |

## Audited routing surfaces

| Location | Current behavior | Category | Disposition |
| --- | --- | --- | --- |
| `apps/api/src/action-flows.ts:957` `classifyVisitorRequest` | Detects informational vs transactional language and action intents such as demo, booking, enrollment, quote, waitlist, and handoff-like lead requests | A | **Migrated.** It now consumes `deterministicSemanticInterpretation().action`; the old regex classifier is in the shared semantic module |
| `apps/api/src/retrieval.ts:39` `classifyQuestionIntent` | Maps wording to pricing, services, hours, policy, support, and other retrieval topics | A | Compatibility classifier for synchronous retrieval/certification callers. Next cutover is to pass the per-turn semantic interpretation into retrieval instead of reclassifying the raw message |
| `apps/api/src/handoff-policy.ts:22` `isExplicitHumanRequest` | Detects explicit requests for a person | A + B | Keep as a deterministic high-priority guard. The semantic interpreter agrees with it, but handoff state must never depend on a model call |
| `apps/api/src/conversation-state.ts:38,56` | Detects greetings, acknowledgements, and conversation closes | A + B | Keep as deterministic tier-0 handling. These turns must bypass retrieval and generation even if a model is unavailable |
| `apps/api/src/conversation-orchestrator.ts:45` `questionLike` | Uses question-shaped wording to decide whether an active workflow turn can interrupt into knowledge | A | Candidate for semantic evidence (`intent` plus confidence); retain the current syntax guard until workflow certification covers mixed answer/question turns |
| `apps/api/src/conversation-orchestrator.ts:71` `standaloneKnowledgeQuestion` | Recognizes short topic-only questions such as `pricing` or `hours` | A | Candidate for semantic interpretation; current narrow guard is intentionally retained as a safe fallback |
| `apps/api/src/conversation-orchestrator.ts:79` `isWorkflowCorrection` | Detects correction prefixes while an active workflow owns the turn | A + B | Keep the deterministic guard because correction precedence is a workflow invariant; semantic output can improve paraphrase coverage later |
| `apps/api/src/conversation-orchestrator.ts:100` `isExitRescueIntent` and `:105` `isExitRescueDecline` | Detects pause/leave/decline language for Exit Rescue | A + B | Keep deterministic until the save-progress side effect has an equivalent confidence and certification gate |
| `apps/api/src/conversation-orchestrator.ts:130` `workflowMatchesActionIntent` | Compares an interpreted action intent to the active workflow capability | B | Keep. This is capability/state matching, not visitor-language interpretation |
| `apps/api/src/action-flows.ts` `triggerPhrases` | Per-action configured phrases | C | Keep as an action-registry fallback for custom tenant actions; prefer canonical `triggerIntents` after semantic cutover |
| `apps/api/src/action-flows.ts:988` `workflowStartScore` | Starts canonical swim, salon, and plan-selection journeys from domain-specific wording | C | Generalize into workflow metadata/qualification predicates; remove tenant/domain regexes from the shared action engine after workflow certification |
| `apps/api/src/action-flows.ts:1041` `detectAction` `phraseScore` | Re-ranks configured actions using raw substring matches | A + D | Keep temporarily for custom actions. Remove from standard action selection once semantic intent agreement and action-routing certification meet the release gate |
| `apps/api/src/conversion-goals.ts:61` and `:shouldAttachPrimaryCta` | Uses visitor wording to decide CTA attachment | A | Already benefits from the shared `classifyVisitorRequest` adapter; next step is to pass canonical intent/mode directly so this module does not re-interpret the message |
| `apps/api/src/experience-signals.ts:204` | Re-checks explicit human wording for recovery/handoff telemetry | B | Keep as a fail-safe telemetry guard; do not make recovery dependent on model availability |
| `apps/api/src/model-routing.ts:routeQuestion` | Chooses model tier from complexity, ambiguity, and lead qualification | B | Keep. This is cost/latency policy, not semantic visitor intent |
| `apps/api/src/pricing-answer.ts:123` | Extracts a named plan from the raw question | A + B | Replace the wording check with semantic `entities.plan` when a canonical interpretation is available; resolver and verified-fact checks remain deterministic |
| `apps/api/src/website-actions.ts` | Extracts CTA/action candidates from crawled website HTML | C | Keep separate. This interprets business-owned website content, not a visitor message |
| `apps/api/src/server.ts` repeated `classifyQuestionIntent(...)` calls | Reclassifies the same raw turn across retrieval, gaps, interruptions, and traces | D | Consolidate to one per-turn interpretation/retrieval projection after shadow rollout |

## Deterministic rules that must not be migrated

These are platform decisions, not language understanding:

- human-active or staff-owned conversations suppress AI;
- safety/security and prompt-injection boundaries;
- tenant and organization isolation;
- provider capability approval and provider-result precedence;
- write authorization and explicit confirmation;
- critical-fact verification, freshness, and conflict blocking;
- workflow cursor ownership, field validation, and state transitions;
- publication and ownership-verification gates;
- action lifecycle/readiness and safe destination checks.

## Removal gates

The remaining compatibility classifiers should be deleted only after all of
the following are true:

1. The semantic shadow report shows no high-confidence disagreement for the
   relevant route class.
2. `semantic:certify` has zero regressions, including unseen paraphrases.
3. `action-routing:certify` remains at or above its 98% release threshold with
   zero unnecessary actions.
4. Workflow/reference certification covers corrections, side questions,
   intent switching, and active handoff precedence.
5. The model path is disabled or unavailable in tests and the deterministic
   fallback produces the same safe platform decision.

The current safe migration is therefore: centralize language interpretation,
keep deterministic execution/trust policy, observe disagreement, then remove
duplicate raw-message classifiers one family at a time.

## Rollout metric

`GET /api/v1/admin/semantic-interpretation/metrics` reports the shadow
comparison window and the following outcome classes:

- `improvement`: a deterministic, high-confidence semantic interpretation
  identified a route the legacy classifier missed;
- `neutral`: semantic and legacy routing agreed;
- `regression`: the semantic result disagreed with a protected platform route;
- `unresolved`: model-only, low-confidence, unknown, or otherwise unlabeled
  disagreement.

`semanticOverrideRate` is calculated over comparable turns:

```text
(improvement + regression) / (improvement + neutral + regression)
```

The response also includes `semanticOverrideRateAllObserved` and
`unresolvedRate`, so a low override rate cannot hide a large unresolved
sample. The endpoint supports `hours`, `businessId`, and `organizationId`
filters and is super-admin only.

The response also includes `intentBreakdown`, with the same counts and rates
for each canonical intent (`pricing_query`, `human_handoff`,
`workflow_answer`, and so on). This makes it possible to retire language
rules selectively: a high overall agreement rate is not enough if one intent
still has a high unresolved or regression rate.

## Per-intent retirement gates

A legacy language rule may be removed only when its canonical intent has:

- enough comparable production samples to make the rate meaningful;
- a regression rate below the intent-specific threshold;
- an acceptable unresolved rate;
- stable results across multiple businesses, not only one tenant;
- zero protected deterministic conflicts;
- certification coverage for the exact behavior being removed.

The thresholds are intentionally different by risk class:

| Intent family | Minimum evidence | Regression gate | Unresolved gate | Required posture |
| --- | --- | ---: | ---: | --- |
| `pricing_query`, `feature_query`, `integration_query` | 100 comparable turns across at least 3 businesses | ≤ 1% | ≤ 10% | Eligible for early semantic takeover when improvement/neutral quality is stable for 7 days |
| `hours_query`, `location_query`, `policy_query` | 150 comparable turns across at least 3 businesses | ≤ 0.5% | ≤ 5% | Require source/trust certification alongside routing certification |
| `human_handoff` | 300 comparable turns across at least 5 businesses | 0% | ≤ 2% | Keep the deterministic handoff guard permanently; semantic rules may only replace duplicate wording branches |
| `workflow_answer`, `workflow_correction` | 500 comparable turns across at least 5 businesses | 0% | ≤ 2% | Require workflow, correction, interruption, and intent-switch certification before removal |
| `action_request` and transactional sub-intents | 500 comparable turns across at least 5 businesses | 0% | ≤ 1% | Semantic interpretation may propose; capability, authorization, confirmation, and execution remain deterministic |

The gate is evaluated from `intentBreakdown`, not the aggregate summary. A
rule is not retired merely because `semanticOverrideRate` is low: low volume,
high unresolved traffic, or a single-business result must keep the rule in
place. When a gate passes, remove one A/D rule family, rerun the full
certification pyramid, and monitor the same intent for another release window
before removing the next family.
