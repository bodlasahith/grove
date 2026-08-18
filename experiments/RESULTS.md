# Grove experiment — graph vs. vector retrieval

**Question:** does traversing grove's fused code+notes graph fetch better agent context, with fewer tokens, than classic vector-space retrieval over the same files?

**Setup.** Corpus = the 125 source files graphify indexed in `~/Documents/waft`. Both retrievers get the same 8 intent-phrased questions, the same tokenizer (camelCase-split, so the vector baseline is *strong*, not a strawman), and the same **2400-token budget** per question. Neither calls an LLM — we measure the raw retrieved context, deterministically, against a hand-labeled gold set. The only thing that differs is selection: **vector ranks isolated chunks by cosine similarity; graph spreads activation across grove's edges** (`calls`, `contains`, `rationale_for`, and grove's note→code `mentions`).

## Headline

| metric | vector | graph |
|---|---|---|
| gold-file recall | 56% | **69%** |
| why-note hit rate | 0% | **75%** |
| signal density (relevant tokens / retrieved) | 17% | **19%** |
| tokens to first gold file | 556 | **640** |
| questions with ≥1 gold file surfaced | 6/8 | **6/8** |

- **why-note hit rate** is the headline: the fraction of "why" questions where the retriever surfaced the *design note that explains the reasoning*. Vector search can only reach it if it shares vocabulary with the query; the graph reaches it by following grove's `mentions` edge from the code the note is about.
- **signal density** is the token-efficiency claim: what share of the budget was spent on relevant content vs. noise.

## Per-question

| id | category | recall (v / g) | why-note (v / g) | density (v / g) |
|---|---|---|---|---|
| why-both-attended | why | 50% / 100% | ❌ / ✅ | 44% / 43% |
| qr-generation | why | 100% / 100% | ❌ / ✅ | 14% / 28% |
| connect-flow | structural | 50% / 50% | ❌ / ✅ | 15% / 27% |
| event-graph-viz | structural | 0% / 0% | ❌ / ❌ | 0% / 0% |
| api-auth | lookup | 100% / 100% | – / – | 23% / 14% |
| icebreakers | lookup | 0% / 0% | – / – | 0% / 0% |
| skill-search-rank | lookup | 50% / 100% | – / – | 29% / 29% |
| mobile-api | lookup | 100% / 100% | – / – | 15% / 14% |

## What each retriever surfaced (per question)

### why-both-attended — _Why can two people only form a connection when they have both attended the same event?_
gold: `packages/api/src/services/graph.ts`, `packages/api/src/routes/connections.ts` · why-note: `docs/architecture-review-2026-07.md`

**vector top:**
  - `packages/api/src/services/graph.ts`:232-276 _(code)_ ⭐
  - `packages/api/src/services/graph.ts`:265-309 _(code)_ ⭐
  - `packages/api/src/routes/groups.ts`:67-111 _(code)_
  - `packages/api/test/connection-event-guard.test.ts`:100-127 _(code)_
  - `packages/api/src/services/graph.ts`:133-177 _(code)_ ⭐
  - `docs/GPT_VISION.md`:1-45 _(code)_

**graph top:**
  - `packages/api/src/services/graph.ts`:1-45 _(code)_ ⭐
  - `README.md`:1-45 _(note)_
  - `docs/architecture-review-2026-07.md`:1-45 _(note)_ 💡
  - `packages/api/src/routes/groups.ts`:1-45 _(code)_
  - `packages/api/test/connection-event-guard.test.ts`:1-45 _(code)_
  - `apps/mobile/src/screens/EventsScreen.tsx`:1-45 _(code)_

### qr-generation — _How are the branded QR codes for the demo produced, and why were they introduced?_
gold: `demo-assets/generate-qr.mjs` · why-note: `HANDOFF.md`

**vector top:**
  - `docs/GPT_ANALYSIS.md`:496-540 _(code)_
  - `demo-assets/generate-qr.mjs`:1-45 _(code)_ ⭐
  - `docs/GPT_ANALYSIS.md`:529-564 _(code)_
  - `docs/GPT_VISION.md`:34-78 _(code)_
  - `apps/mobile/src/config.ts`:1-9 _(code)_
  - `docs/architecture-review-2026-07.md`:1-45 _(code)_

**graph top:**
  - `demo-assets/generate-qr.mjs`:1-45 _(code)_ ⭐
  - `docs/GPT_ANALYSIS.md`:1-45 _(document)_
  - `HANDOFF.md`:1-45 _(note)_ 💡
  - `apps/mobile/src/config.ts`:1-9 _(code)_
  - `apps/mobile/src/screens/ScanScreen.tsx`:1-45 _(code)_
  - `apps/web/src/app/e/[code]/page.tsx`:1-21 _(code)_

### connect-flow — _Walk me through what happens end to end when two attendees connect at an event._
gold: `packages/api/src/routes/connections.ts`, `packages/api/src/services/graph.ts` · why-note: `docs/architecture-review-2026-07.md`

**vector top:**
  - `docs/customer-discovery.md`:34-78 _(code)_
  - `apps/mobile/src/screens/EventsScreen.tsx`:331-375 _(code)_
  - `packages/api/src/services/graph.ts`:133-177 _(code)_ ⭐
  - `apps/mobile/src/screens/EventsScreen.tsx`:397-441 _(code)_
  - `apps/mobile/src/components/qr/AnimatedGradient.tsx`:34-54 _(code)_
  - `packages/api/src/index.ts`:100-144 _(code)_

**graph top:**
  - `docs/customer-discovery.md`:1-45 _(document)_
  - `apps/mobile/src/screens/EventsScreen.tsx`:1-45 _(code)_
  - `packages/api/src/services/graph.ts`:1-45 _(code)_ ⭐
  - `docs/architecture-review-2026-07.md`:1-45 _(note)_ 💡
  - `apps/mobile/src/components/qr/AnimatedGradient.tsx`:1-45 _(code)_
  - `packages/api/src/index.ts`:1-45 _(code)_

### event-graph-viz — _How is the interactive event relationship visualization drawn on the web app?_
gold: `apps/web/src/components/EventGraph.tsx` · why-note: `docs/architecture-review-2026-07.md`

**vector top:**
  - `demo-assets/generate-qr.mjs`:67-111 _(code)_
  - `README.md`:34-78 _(code)_
  - `docs/GPT_VISION.md`:100-144 _(code)_
  - `docs/GPT_ANALYSIS.md`:298-342 _(code)_
  - `docs/GPT_VISION.md`:166-210 _(code)_
  - `README.md`:100-144 _(code)_

**graph top:**
  - `demo-assets/generate-qr.mjs`:1-45 _(code)_
  - `HANDOFF.md`:1-45 _(note)_
  - `README.md`:1-45 _(concept)_
  - `docs/GPT_VISION.md`:1-45 _(document)_
  - `apps/web/src/app/about/page.tsx`:1-45 _(code)_
  - `packages/api/src/services/graph.ts`:1-45 _(code)_

### api-auth — _How does the backend verify that an incoming API request is from an authenticated user?_
gold: `packages/api/src/lib/auth.ts` · (no explaining note — control)

**vector top:**
  - `packages/api/src/lib/auth.ts`:1-45 _(code)_ ⭐
  - `packages/api/src/lib/auth.ts`:34-60 _(code)_ ⭐
  - `apps/mobile/src/api.ts`:67-111 _(code)_
  - `apps/mobile/src/api.ts`:34-78 _(code)_
  - `apps/mobile/src/api.ts`:100-144 _(code)_
  - `apps/mobile/src/api.ts`:133-157 _(code)_

**graph top:**
  - `packages/api/src/lib/auth.ts`:1-45 _(code)_ ⭐
  - `.claude/council-cache/local-council-1784672224.md`:1-45 _(note)_
  - `README.md`:1-45 _(note)_
  - `apps/mobile/src/api.ts`:1-45 _(code)_
  - `packages/api/src/routes/events.ts`:1-45 _(code)_
  - `packages/api/src/routes/connections.ts`:1-45 _(code)_

### icebreakers — _How does the backend produce icebreaker prompts for a new connection?_
gold: `packages/api/src/services/icebreakers.ts` · (no explaining note — control)

**vector top:**
  - `.claude/skills/ui-ux-pro-max/scripts/core.py`:1-45 _(code)_
  - `apps/mobile/src/components/scan/ProfilePreview.tsx`:100-144 _(code)_
  - `apps/mobile/src/api.ts`:133-157 _(code)_
  - `README.md`:133-177 _(code)_
  - `apps/mobile/src/api.ts`:100-144 _(code)_
  - `packages/api/src/routes/connections.ts`:67-111 _(code)_

**graph top:**
  - `.claude/skills/ui-ux-pro-max/scripts/core.py`:1-45 _(code)_
  - `apps/mobile/src/components/scan/ProfilePreview.tsx`:1-45 _(code)_
  - `apps/mobile/src/api.ts`:1-45 _(code)_
  - `README.md`:1-45 _(concept)_
  - `docs/architecture-review-2026-07.md`:1-45 _(note)_
  - `.claude/council-cache/local-council-1784672224.md`:1-45 _(note)_

### skill-search-rank — _How does the design-skill search score and rank matching results?_
gold: `.claude/skills/ui-ux-pro-max/scripts/core.py`, `.claude/skills/ui-ux-pro-max/scripts/search.py` · (no explaining note — control)

**vector top:**
  - `.claude/skills/ui-ux-pro-max/scripts/design_system.py`:166-210 _(code)_
  - `packages/shared/src/analytics.ts`:34-78 _(code)_
  - `.claude/skills/ui-ux-pro-max/scripts/core.py`:397-441 _(code)_ ⭐
  - `.claude/skills/ui-ux-pro-max/scripts/design_system.py`:232-276 _(code)_
  - `apps/web/src/components/EventGraph.tsx`:133-168 _(code)_
  - `.claude/skills/ui-ux-pro-max/scripts/core.py`:265-309 _(code)_ ⭐

**graph top:**
  - `.claude/skills/ui-ux-pro-max/scripts/design_system.py`:1-45 _(code)_
  - `.claude/skills/ui-ux-pro-max/SKILL.md`:1-45 _(note)_
  - `HANDOFF.md`:1-45 _(note)_
  - `packages/shared/src/analytics.ts`:1-45 _(code)_
  - `.claude/skills/ui-ux-pro-max/scripts/core.py`:1-45 _(code)_ ⭐
  - `apps/web/src/components/EventGraph.tsx`:1-45 _(code)_

### mobile-api — _How does the mobile client send authenticated requests to the backend?_
gold: `apps/mobile/src/api.ts` · (no explaining note — control)

**vector top:**
  - `packages/api/src/lib/auth.ts`:1-45 _(code)_
  - `packages/api/src/index.ts`:1-45 _(code)_
  - `packages/api/src/lib/auth.ts`:34-60 _(code)_
  - `packages/api/src/routes/events.ts`:34-78 _(code)_
  - `packages/api/src/routes/connections.ts`:34-78 _(code)_
  - `packages/api/src/index.ts`:34-78 _(code)_

**graph top:**
  - `packages/api/src/lib/auth.ts`:1-45 _(code)_
  - `packages/api/src/index.ts`:1-45 _(code)_
  - `.claude/council-cache/local-council-1784672224.md`:1-45 _(note)_
  - `README.md`:1-45 _(note)_
  - `packages/api/src/routes/events.ts`:1-45 _(code)_
  - `packages/api/src/routes/connections.ts`:1-45 _(code)_

---
_Reproduce: `node experiments/bench.mjs`. ⭐ = gold answer file, 💡 = explaining note._