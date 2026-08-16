# Grove pilot — graph vs. vector across 5 open-source repos

Scales the waft experiment to a small, diverse sample to test whether the retrieval
result generalizes. **Recall was the goal.** Repos: `commander.js`, `chalk`, `axios` (JS),
`click`, `requests` (Python).

## Method

Per repo, fully automated and key-free:

1. `git clone --depth 1` → `graphify . --code-only --no-viz` (local AST, no LLM key) →
   `grove-link` → `grove-merge`. grove's note→code `mentions` edges come from grove's own
   deterministic linker, so no LLM extraction is needed.
2. **Gold from note→code edges** (auto, no hand-labeling): each topical note that links to
   ≥2 distinct non-generic code files becomes a candidate; `gold_files` = the code the note
   is about (ranked by note-specificity), `why_note` = the note. `extract-candidates.mjs`.
3. **Questions**: one subagent per repo turns each candidate into an intent-phrased
   question, told to use plain domain words and *not* name files or copy identifiers.
4. **Bench**: the shipped `src/retrieve.mjs` (vector + graph) over each repo's own
   grove-graph, equal 1800-token budget. Corpus read live from the just-cloned repo, so
   graph and text are coherent. `bench-multi.mjs`. 24 scorable questions total.

## Results

| repo | n | recall (v / g) | why-note (v / g) | density (v / g) |
|---|---|---|---|---|
| commander | 6 | 25% / **25%** | 67% / 0% | 26% / 16% |
| axios | 8 | 13% / **16%** | 13% / 25% | 18% / 14% |
| click | 8 | 19% / **25%** | 75% / 13% | 32% / 22% |
| chalk | 1 | 0% / 0% | 100% / 0% | 20% / 0% |
| requests | 1 | 50% / **75%** | 100% / 0% | 80% / 50% |
| **overall** | **24** | **19% / 23%** | **54% / 13%** | 27% / 18% |

## Finding 1 — recall generalizes (graph ≥ vector)

Seeded from the same signal, graph matches or slightly beats vector on **code recall**
across every substantive repo (commander 25/25, axios 13/16, click 19/25; overall 19→23%).
Graph's 1-hop structural spread pulls in a few related files vector misses. Absolute recall
is low because gold sets are broad (up to 4 files) and questions are hard — but the
*relative* parity/edge is the point, and it holds across 5 repos and 2 languages. **This is
the answer to "does it generalize on recall": yes.**

## Finding 2 — this methodology cannot test the why-note thesis (it inverts it)

On waft, graph reached the explaining note 75% vs vector 0%. Here it's **reversed**
(vector 54% vs graph 13%) — not because grove regressed, but because the test is
structurally unfair to grove's thesis:

- **The questions were generated *from* the notes**, so a question shares vocabulary with
  its note. Vector then finds the note directly by cosine (e.g. chalk: vector surfaced
  `readme.md:133`). grove's whole premise is the *opposite* case — a note whose words
  don't overlap the question, reachable only by a graph edge. Auto-gold destroys exactly
  the condition grove is built for.
- **grove also structurally down-ranks notes**: `graphRetrieve` surfaces notes only when
  reached *from* activated code, ranked below it, capped at 2 — never as a direct cosine
  hit. Great when the note is bonus context (waft); it suppresses the note when the note
  *is* the best answer (a conceptual doc that does match the query).

**Implication:** a fair at-scale why-note test needs questions that are lexically
*independent* of the notes (the waft hand-labeled style) — you can't derive both the
question and the gold note from the same text. And there's a real product lever here:
letting notes compete on direct relevance (not only via code-reach) would help when the
doc itself is the answer.

## Also surfaced

- **grove only links markdown.** `requests` docs are `.rst` (Sphinx) → invisible to
  `grove-link`, so it yielded 1 candidate despite rich docs. `.rst`/other note formats are
  a real coverage gap.

## Reproduce

Scripts are repo-agnostic; the built repos live in a scratch workspace (not committed).
```
# per repo: clone --depth 1 → graphify . --code-only --no-viz → grove-link → grove-merge
node experiments/pilot/extract-candidates.mjs <repoDir> <grove.json> <name> > <name>-candidates.json
# generate one question per candidate (subagent), save to questions/<name>.json
node experiments/pilot/bench-multi.mjs <workspaceDir>
```
`results/` holds the generated candidates, questions, and aggregated `pilot-results.json`.
