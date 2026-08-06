# grove

**Shared graph memory between a developer and their coding agent.**

Grove turns your repo's markdown notes into first-class nodes in a code knowledge
graph, linked to the exact code they talk about — so an agent fetching context gets the
*why* (design notes, rationale, handoffs) alongside the *what* (the code), by following
graph edges instead of hoping a vector search shares vocabulary with the question.

It sits on top of **graphify**, which already extracts a code graph (`graph.json`) with
real node ids, communities, and relations (`calls`, `contains`, `imports_from`,
`rationale_for`, …). Grove adds the **note layer** and fuses it in.

## The problem it fixes

graphify's LLM pass links notes to code by *guessing* symbol ids. On the `waft` repo
that produced **232 dangling doc→code edges** — edges pointing at code nodes that don't
exist. Grove's Phase 1 linker is **deterministic**: it only emits an edge when a note's
mention resolves to a real code-node id. **Zero dangling edges, by construction.**

On waft: 18 notes → **276 note→code edges, 0 dangling** (713 of 1596 candidate mentions
resolved, ~45%; the rest are dropped, never faked).

## Pipeline

```
graphify graph.json ──┐
                      ├─▶ link.mjs ──▶ grove.json ──┐
repo markdown notes ──┘   (note layer)              ├─▶ merge.mjs ──▶ grove-graph.json
                                                    │                (fused, graphify schema)
                                                    └─▶ explain.mjs / grove-query.mjs
                                                        (queries)
```

1. **`link`** — resolve note mentions to real code nodes → `grove.json` (note nodes,
   note→code edges, `[[wikilinks]]`). Only resolved edges are emitted.
2. **`merge`** — fold the note layer into graphify's node-link schema → `grove-graph.json`.
   Same schema, so graphify's existing MCP server serves notes+code together, no changes.
3. **`explain`** — reverse query: *"what notes explain this code?"*
4. **`query`** — one-shot graph queries for an agent (via Bash): `neighbors` / `explain` / `search`.

## Usage

```bash
# 1. link notes to code (run from anywhere)
node src/link.mjs <repoDir> <graph.json> [--out grove.json]
#    e.g.
node src/link.mjs ~/Documents/waft ~/Documents/waft/graphify-out/graph.json

# 2. fuse into a graphify-schema graph
node src/merge.mjs <graph.json> <grove.json> [--out grove-graph.json]

# 3. reverse query — which notes explain this code?
node src/explain.mjs <grove.json> connections.ts

# 4. agent queries over the fused graph (GROVE_GRAPH env overrides the default path)
node src/grove-query.mjs neighbors connectionRoutes
node src/grove-query.mjs explain graph.ts
node src/grove-query.mjs search connection
```

Installed as bins (`npm link` or global install): `grove-link`, `grove-merge`,
`grove-explain`, `grove-query`.

## Does the graph actually help? (the experiment)

`experiments/` holds a fair, reproducible benchmark: **graph traversal vs. vector-space
retrieval** for agent context, seeded from the *same* signal so the only variable is
whether you follow grove's edges.

Headline on waft (equal 1800-token budget, 8 gold questions): **code recall is a tie
(50%/50%), but the "why-note hit rate" goes from 0% (vector) to 75% (graph)** — vector
never surfaces the design note that explains a decision; grove reaches it via one
`mentions` edge. See [`experiments/README.md`](experiments/README.md) and run:

```bash
node experiments/bench.mjs        # writes experiments/RESULTS.md
```

## Status

Phase 1 (deterministic note↔code linker + merge + queries) is complete and validated on
waft. No runtime dependencies — plain Node ≥ 18.
