# Grove experiment — does graph retrieval beat vector retrieval for agent context?

This is the efficiency test grove was built to answer: when a coding agent needs
context, does **traversing grove's fused code+notes graph** fetch better context, at
equal token budget, than **classic vector-space retrieval** over the same files?

Target repo: `~/Documents/waft` (125 files graphify indexed). No LLM in the loop — we
measure the *raw retrieved context* deterministically against a hand-labeled gold set,
because that's the thing an agent would actually be fed.

## Run it

```bash
node experiments/bench.mjs            # default 1800-token budget/question
node experiments/bench.mjs --budget 2400
```

Writes `experiments/RESULTS.md` (full per-question breakdown of what each side surfaced).

## The design (why it's a fair fight, not a strawman)

| | vector baseline | graph |
|---|---|---|
| corpus | same 125 files | same 125 files |
| tokenizer | camelCase-split + light stemming | **same** |
| **seed signal** | TF-IDF cosine over chunks | **the same cosine** (`scoredChunks`) |
| token budget | 1800 (equal) | **1800 (equal)** |
| selection | top cosine chunks | seed → **traverse grove edges** → notes + 1-hop structural neighbors |

The two retrievers are seeded from the *identical* signal. The **only** difference is
that the graph then follows edges — grove's note→code `mentions`, graphify's
`calls`/`contains`/`rationale_for` — so any delta is the *traversal*, nothing else.

## Headline result (1800-token budget, 8 questions)

| metric | vector | graph |
|---|---|---|
| gold-file recall | 50% | **50%** — parity (same seed) |
| **why-note hit rate** | **0%** | **75%** |
| signal density | 21% | **23%** |
| questions with ≥1 gold surfaced | 5/8 | 5/8 |

**The one that matters: why-note hit rate — 0% → 75%.** On conceptual "why" questions,
the vector baseline never once surfaced the design note that explains the reasoning,
because that note shares almost no vocabulary with the question. The graph reached it
every time the answer code was found, by following a single `mentions` edge.

Concrete example — *"Why can two people only connect if they both attended the same event?"*
- **vector** returned 3 chunks of the right code, then filled the budget with a sibling
  route and a test file. No explanation of *why* the rule exists.
- **graph** returned the same answer code **plus `docs/architecture-review-2026-07.md`**
  (the note arguing the both-attended rule) **plus** the structurally-linked scan-flow
  code that shares no query words — the context an agent needs to actually reason.

## Honest caveats (this is not a rigged win)

- **Parity, not dominance, on locating code.** Identical seeds → identical code recall
  (50/50). Graph's edge is the *surrounding* context, not finding the entry point.
- **Tight budgets are a real tradeoff.** At 1000 tokens graph recall dips to 38% (it
  spends some budget reaching notes) — but reaches the *first* gold answer in ~80 tokens
  vs the baseline's 300, because it opens each file at its most-relevant region.
- **No explaining note → no advantage.** On the pure-lookup control questions
  (`icebreakers`, `mobile-api`, `api-auth`, `skill-search`) grove correctly shows *no*
  lift — it doesn't manufacture relevance where the graph has nothing curated to add.
- **If the code isn't found, its note isn't reached.** `event-graph-viz` misses for both
  methods, so graph can't reach that note either — the note-reach rides on the seed.

## Reproducibility caveat (found while hardening)

These numbers were computed against waft's **working tree as of the graph snapshot
(2026-07-28)**. The retrievers read *live file contents* from disk (correct for a
context tool — you want current code), but the graph is a point-in-time snapshot. waft
is a live repo, so once its files drift from the snapshot, the corpus text and the graph
structure no longer line up and the exact figures move (e.g. a later run over a drifted
waft gave 44%/44% recall, 0%/50% why-note). **The qualitative result is robust** — graph
still reaches the why-note where vector never does — but the precise numbers are only
reproducible against the snapshot they were built on.

To reproduce exactly: rebuild the graph from the current tree (`graphify <repo>` →
`grove-link` → `grove-merge`) so graph and files are coherent, then re-run. A stable
regression harness would pin a frozen corpus alongside the graph; not yet done.

## Files

- `questions.json` — 8 intent-phrased questions with hand-labeled gold + why-notes
- `bench.mjs` — runs both retrievers, scores against gold, writes `RESULTS.md`
- `RESULTS.md` — generated per-question breakdown of what each side surfaced

Both retrievers live in **`../src/retrieve.mjs`** — the same core the `grove context` CLI
and MCP server use, so this benchmark measures exactly what ships, not a fork.
