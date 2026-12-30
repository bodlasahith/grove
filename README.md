# grove

**Shared graph memory between a developer and their coding agent.**

Grove turns your repo's markdown (and `.rst` / `.txt`) notes into first-class nodes in a code knowledge
graph, linked to the exact code they talk about — so an agent fetching context gets the
*why* (design notes, rationale, handoffs) alongside the *what* (the code), by following
graph edges instead of hoping a vector search shares vocabulary with the question.

It sits on top of **graphify**, which already extracts a code graph (`graph.json`) with
real node ids, communities, and relations (`calls`, `contains`, `imports_from`,
`rationale_for`, …). Grove adds the **note layer** and fuses it in.

**Does it help?** On a pinned benchmark, plain vector search and grove find the answer
code equally often (44% / 44%). But only grove surfaces the design note that explains
*why* the code works that way: **0% → 75%**. That holds against dense embeddings too
(semantic search: still 0%). [The experiment ↓](#does-the-graph-actually-help-the-experiment)

## Quickstart

Needs Node ≥ 18 and [graphify](https://pypi.org/project/graphifyy/) (builds the code
graph; no LLM key needed for grove's use):

```bash
uv tool install graphifyy                    # or: pipx install graphifyy
npm install -g github:bodlasahith/grove      # or prefix each command with: npx github:bodlasahith/grove

cd your-repo
grove build                                  # code graph + link your markdown notes → graphify-out/
grove build --update                         # after code changes: re-extract only what changed, re-link notes
grove context "why do retries use jittered backoff?"
```

**Give it to Claude Code** (or any MCP client). From your repo:

```bash
grove init        # writes .mcp.json (registers the MCP server) + a CLAUDE.md snippet
```

Or register by hand: `claude mcp add grove -- grove mcp`.

The agent gets three tools: `grove_context` (code plus the notes that explain it),
`grove_note` (record a decision as a graph-linked note, so the next session knows *why*) and
`grove_stale` (which notes have drifted from their code, so it doesn't trust an outdated *why*).
`grove init` also adds a short block to `CLAUDE.md` (between `<!-- grove:start/end -->` markers,
safe to re-run) telling the agent to call `grove_context` first and `grove_note` on non-obvious
decisions, so it keeps the memory up to date instead of only reading it. `--dry-run` previews.

Other commands: `grove note`, `grove stale` (flags notes whose code changed since they were
written), `grove --help`.

**How big is the graph, and is it still sound?** `grove stats` prints node/note/edge counts, lists notes that
link to no code, and re-checks the 0-dangling-edges promise on your built graph (exit 1 if it fails; `--json` available).

**Something not working?** `grove doctor` checks Node, graphify, the built graph, `.mcp.json` and
the `CLAUDE.md` block, and prints the exact fix for each problem (read-only).

**In CI:** `grove stale --strict` exits 1 if any note is stale and 2 if linked code is missing.
`grove stale --brief` prints one line per note when the full list is long.
Copy [`examples/grove-stale.yml`](examples/grove-stale.yml) to `.github/workflows/` to fail the
build on drift (it needs `fetch-depth: 0`, since staleness is read from git history).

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

## Pipeline, step by step

`grove build` runs these for you. Run them by hand to point at a graph somewhere else:

```bash
# 0. code graph (graphify, no LLM key needed)
graphify <repoDir> --code-only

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

Installed as bins: `grove` (dispatcher: `grove <cmd>`), plus `grove-link`, `grove-merge`,
`grove-explain`, `grove-query`, `grove-context`, `grove-note`, `grove-stale`, `grove-mcp` (and `grove stats`).

## See it in 10 seconds

```bash
node experiments/demo.mjs      # same question, plain search vs grove, side by side
```

Both find the answer code; only grove also surfaces the design note explaining *why*.
There's an interactive explainer + live demo in [`demo/`](demo/).

## Phase 2 — using grove in an agent workflow

Phase 1 builds the graph; Phase 2 makes an agent actually *use* it. The winning
retrieval from the experiment (seed by lexical relevance → traverse grove's edges →
return code **plus** the notes that explain it) ships as one reusable core
(`src/retrieve.mjs`) behind two front doors.

**CLI — `grove context`:** assembled, budget-bounded context for a question.

```bash
node src/context.mjs "Why do connections require both people to have attended?"
node src/context.mjs "how are QR codes generated" --budget 1200 --json
#   --graph <grove-graph.json>  (default $GROVE_GRAPH)   --repo <dir>   --vector (baseline)
```

Output is markdown: a **Code** section (the answer) and a **Why — notes & rationale**
section (the design notes reached via grove's `mentions` edges).

**MCP server — `grove_context`, `grove_note` + `grove_stale` tools:** so an agent calls grove live, mid-session.

```bash
claude mcp add grove -- grove mcp      # run from the repo; or: -- node <path-to-grove>/src/mcp.mjs
#   set GROVE_GRAPH, or pass `graph` in the tool call, to target a different repo
```

Zero dependencies — a minimal newline-delimited JSON-RPC loop (the MCP stdio transport).
`grove_context` takes `{ question, budget?, graph?, repo?, method? }` and returns the same
assembled context the CLI prints. `grove_note` (below) is the write-back tool.

## Phase 3 — write-back: the agent grows the memory

Retrieval only pays off if the *why* is written down. Phase 3 lets an agent (or you)
**capture a decision the moment it's made**, so it's there for the next session:

```bash
node src/note.mjs "Why retries use jittered backoff" \
  --why "Fixed-interval retries synchronized across clients and stampeded the DB; jitter spreads them out." \
  --files src/retry.ts --symbols withRetry,backoff
```

This is the exact inverse of retrieval, and it reuses the **same deterministic resolver**
as the batch linker (`src/link-core.mjs`), so a written-back note is linked by identical
rules to a full rebuild — no drift. Concretely, `grove note`:

1. writes a real markdown note to `.grove/notes/` (a file a human reads and git tracks),
2. resolves its `--files`/`--symbols` to real code nodes — **only resolved mentions become
   edges, 0 dangling** — and splices the note + edges straight into `grove-graph.json`,
3. so it's retrievable in the **very next** `grove context` call, and picked up unchanged
   on any future `link`/`merge` rebuild (it's just a `.md` file).

As an MCP tool, `grove_note` takes `{ title, why, body?, files?, symbols?, graph?, repo? }`.
Point an agent at it with a standing instruction like *"when you make a non-obvious
decision, call grove_note to record the why"* — and grove stops being read-only memory and
starts being a memory the agent **maintains**. See [`.grove/notes/`](.grove/notes/) for an
example note this produced.

## Does the graph actually help? (the experiment)

`experiments/` holds a fair, reproducible benchmark: **graph traversal vs. vector-space
retrieval** for agent context, seeded from the *same* signal so the only variable is
whether you follow grove's edges.

Headline on waft (equal 1800-token budget, 8 gold questions): **code recall is a tie
(44%/44%), but the "why-note hit rate" goes from 0% (vector) to 75% (graph)** — vector
never surfaces the design note that explains a decision; grove reaches it via one
`mentions` edge. Runs against a pinned fixture (`experiments/fixtures/`), so it's
reproducible regardless of the source repo's live tree. See
[`experiments/README.md`](experiments/README.md) and run:

```bash
node experiments/bench.mjs        # writes experiments/RESULTS.md
```

**Generalization:** the same comparison scaled to **22 OSS repos across 4 languages**
(JS/TS, Python, Go, Rust; 125 auto-generated questions) shows the recall edge holds —
graph ≥ vector on **124/125** questions (overall recall 13%→17%). See
[`experiments/pilot/PILOT.md`](experiments/pilot/PILOT.md).

## Status

What's next: [ROADMAP.md](ROADMAP.md). What shipped when: [CHANGELOG.md](CHANGELOG.md).

- **Phase 1** — deterministic note↔code linker + merge + queries. Complete, validated on waft.
- **Phase 2** — `grove context` CLI + `grove_context` MCP tool over a shared retrieval core
  (`src/retrieve.mjs`); the experiment benchmarks that same core, so what we measure is
  what ships. Complete.
- **Phase 3** — write-back: `grove note` CLI + `grove_note` MCP tool capture a decision as a
  graph-linked note (via the shared `src/link-core.mjs` resolver, so incremental and full
  rebuild stay identical). The agent maintains the memory, not just reads it. Complete.
- **Phase 4** — freshness: `grove stale` audit + inline staleness tags detect when a note's
  linked code changed since the note was written, so stale rationale is flagged, not served
  silently. Git-based (file-level last-commit time); falls back to mtime without git. Complete.

## Phase 4 — Freshness: runtime staleness detection

Grove guarantees 0 dangling edges at **build time** — a note only links to code that
exists. But code evolves. Phase 4 extends that promise to **read time**: if a note's
linked code changed since the note was written, the note may now explain code that no
longer exists or has drifted. Serving stale rationale silently is worse than silence,
so we detect it and flag it.

**Staleness signal:** git. A note's *as-of* time is the last commit that touched the note
file; a linked code file is "changed since" if its last commit is newer **or** it has
uncommitted edits. File-level granularity (future versions can use git blame on a node's
line range). Zero stored state — works on human-authored notes too. Falls back to mtime
without git.

**`grove stale` audit:**

```bash
node src/stale.mjs                  # audit all notes in the graph
node src/stale.mjs --json           # machine-readable output
node src/stale.mjs --strict         # exit 2 if any note is missing linked code,
                                    # exit 1 if stale, 0 if fresh (for CI)
```

Output groups notes by freshness: fresh, stale (linked code changed), missing (linked
code deleted), unknown (fallback to mtime, uncertain).

**Inline freshness tags:** `grove context` and the MCP `grove_context` tool flag any
surfaced note whose linked code drifted, so an agent doesn't trust stale rationale:

```bash
node src/context.mjs "why do connections require both people to have attended?"
#
# ### .grove/notes/why-connections-require-both.md:1-8 — note: Why connections require both
# ⚠ may be stale — linked code changed since this note (src/connections.ts)
#
# Explanation text...
```

Use `--no-fresh` to disable the git check (useful in environments without git history).

No runtime dependencies — plain Node ≥ 18.
