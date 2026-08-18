# Grove OSS benchmark — graph vs. vector across 22 repos (4 languages)

Scales the waft experiment to a broad sample to test whether the retrieval result
generalizes. **Recall was the goal.** Grew from a 5-repo pilot to **22 repos** spanning
JS/TS, Python, Go, and Rust; **125 auto-generated questions**.

## Method

Per repo, fully automated and key-free (the ~20-repo build ran as a background workflow):

1. `git clone --depth 1` → `graphify . --code-only --no-viz` (local AST, no LLM key) →
   `grove-link` → `grove-merge`. grove's note→code `mentions` edges come from grove's own
   deterministic linker, so no LLM extraction is needed.
2. **Gold from note→code edges** (no hand-labeling): each topical note linking to ≥2
   distinct non-generic code files → `gold_files` = the code the note is about,
   `why_note` = the note (`extract-candidates.mjs`).
3. **Questions**: one subagent per repo turns each candidate into an intent-phrased
   question, told to use plain domain words and *not* name files or copy identifiers.
4. **Bench**: the shipped `src/retrieve.mjs` (vector + graph), equal 1800-token budget,
   over each repo's own grove-graph with its live (coherent) corpus (`bench-multi.mjs`).

## Results

| | vector | graph |
|---|---|---|
| **code recall** (125 Q) | 13% | **17%** |
| per-question recall: **graph ≥ vector on 124/125** | graph wins 17 · vector wins 1 · tie 107 | |
| why-note hit | 53% | 52% |
| signal density | 25% | 21% |

By language (graph ≥ vector on recall in **every** one):

| language | repos | n | recall (v / g) | why-note (v / g) |
|---|---|---|---|---|
| JS/TS | 11 | 64 | 9% / **11%** | 56% / 52% |
| Python | 8 | 43 | 17% / **22%** | 42% / 44% |
| Go | 2 | 10 | 33% / **43%** | 80% / 80% |
| Rust | 1 | 8 | 3% / **3%** | 50% / 63% |

Absolute recall is low — gold sets are broad (≤4 files) and questions are hard — but the
benchmark is a *relative* comparison under an equal budget, and there graph is decisive.

## Finding 1 — recall generalizes (graph ≥ vector), across languages

Seeded from the same signal, graph matches or beats vector on code recall on **124 of 125
questions** (strictly better on 17, worse on 1), and leads in every language. Graph's 1-hop
structural spread pulls in related files vector's isolated-chunk ranking misses. **This is
the answer to "does the recall result generalize past waft": yes — 22 repos, 4 languages.**

## Finding 2 — the pilot exposed a real retrieval defect, now fixed

Pre-fix, graph reached the explaining note far *less* than vector (13% vs 54% on the first
5 repos) — an inversion of waft (graph 75% / vector 0%). Two causes:

- **Test artifact:** questions are generated *from* the notes, so they share the note's
  vocabulary and vector finds the note directly by cosine. grove's *unique* value is the
  opposite case — a note whose words don't overlap the query, reachable only by a graph
  edge — which only the waft hand-labeled set measures. Auto-gold can't test edge-reach.
- **Genuine defect (fixed):** `graphRetrieve` surfaced notes *only* when reached from
  activated code, never as a direct cosine hit — suppressing a conceptual doc that itself
  best answers the query. Fix: notes now also rank on their own relevance
  (`DIRECT_NOTE_WEIGHT`), scored as `max(direct relevance, reach-from-code)`.

Post-fix, why-note is at parity across the 22 repos (52% vs 53%), **with zero change to
waft** (still 44/44 recall, 0%/75% why-note — edge-reach still uniquely finds the
non-matching notes). So grove is ≥ vector on why-note in *both* regimes.

**Caveat (since resolved):** the parity here is graph no longer *suppressing* notes vector
finds — not proof of edge-reach superiority. A fair at-scale test needs questions lexically
independent of the notes — done in **Study C** (`bench-strat.mjs`, written up in
[`../PAPER.md`](../PAPER.md) §6): with code-derived questions stratified by question↔note
overlap, grove beats vector on why-note **42% vs 24%**, and **17% vs 2%** in the low-overlap
stratum where only an edge can reach the note.

## Also surfaced (and fixed)

- **Go/Rust were silently invisible.** `retrieve.mjs`'s corpus filter allowed only
  `ts/js/py/…`, excluding `.go`/`.rs` even though `grove-link` links them — so cobra, gin,
  clap scored 0 until the filter was widened to match `link.mjs`. (Fixed; they now score
  and graph leads: cobra 36→46%, gin 25→33%.)
- **grove only links markdown.** `tenacity`/`requests` docs are `.rst` (Sphinx) →
  near-invisible. `dayjs`, `qs` dropped too — their markdown references npm *deps*
  (resolving to `package.json`), not their own source. 3 of 25 repos yielded 0 candidates.

## Reproduce

Scripts are repo-agnostic; built repos live in a scratch workspace (not committed).
```
# per repo: clone --depth 1 → graphify . --code-only --no-viz → grove-link → grove-merge
node experiments/pilot/extract-candidates.mjs <repoDir> <grove.json> <name> > <name>-candidates.json
# one question per candidate (subagent), saved to questions/<name>.json
node experiments/pilot/bench-multi.mjs <workspaceDir>
```
`results/` holds the generated candidates, questions, and aggregated `pilot-results.json`
for all 22 repos.
