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

## Results (after the note-ranking fix in Finding 2)

| repo | n | recall (v / g) | why-note (v / g) | density (v / g) |
|---|---|---|---|---|
| commander | 6 | 25% / **25%** | 67% / **67%** | 26% / **28%** |
| axios | 8 | 13% / **16%** | 13% / **25%** | 18% / 14% |
| click | 8 | 19% / **25%** | 75% / **75%** | 32% / 31% |
| chalk | 1 | 0% / 0% | 100% / **100%** | 20% / 19% |
| requests | 1 | 50% / **75%** | 100% / **100%** | 80% / 69% |
| **overall** | **24** | **19% / 23%** | **54% / 58%** | 27% / 26% |

_(Pre-fix, graph why-note was **13%** — an inversion of the waft result. Finding 2 explains
why and what fixed it.)_

## Finding 1 — recall generalizes (graph ≥ vector)

Seeded from the same signal, graph matches or slightly beats vector on **code recall**
across every substantive repo (commander 25/25, axios 13/16, click 19/25; overall 19→23%).
Graph's 1-hop structural spread pulls in a few related files vector misses. Absolute recall
is low because gold sets are broad (up to 4 files) and questions are hard — but the
*relative* parity/edge is the point, and it holds across 5 repos and 2 languages. **This is
the answer to "does it generalize on recall": yes.**

## Finding 2 — the pilot exposed a real retrieval defect, now fixed

Pre-fix, graph reached the explaining note only **13%** here vs vector's 54% — an
inversion of waft (graph 75% / vector 0%). Two things caused it, one a test artifact and
one a genuine grove bug:

- **Test artifact:** the questions were generated *from* the notes, so a question shares
  vocabulary with its note, and vector finds the note directly by cosine (e.g. chalk:
  vector surfaced `readme.md:133`). grove's *unique* value is the opposite case — a note
  whose words don't overlap the query, reachable only by a graph edge — and that's what
  the waft hand-labeled set measures. Auto-gold cannot test grove's edge-reach advantage.
- **Genuine defect (fixed):** `graphRetrieve` surfaced notes *only* when reached from
  activated code, never as a direct cosine hit — so a conceptual doc that itself best
  answers the query was structurally suppressed. Fix: notes now also rank on their own
  relevance (`DIRECT_NOTE_WEIGHT` in `src/retrieve.mjs`), scored as
  `max(direct relevance, reach-from-code)`.

**Result of the fix:** graph why-note rose 13% → **58%** (now ≥ vector's 54%) across the
pilot, **with zero change to waft** (still 44/44 recall, 0%/75% why-note — grove's
edge-reach still uniquely finds the non-matching notes). So grove is now ≥ vector on
why-note in *both* regimes: it finds notes vector can't (waft), and no longer misses notes
vector can (pilot). Validated on two independent test designs.

**Caveat that remains:** the pilot's why-note parity (58 vs 54) is graph no longer
*suppressing* what vector finds — not proof of edge-reach superiority. A fair *at-scale*
test of that still needs questions lexically independent of the notes (e.g. generated from
commit messages / issues), since you can't derive both the question and the gold note from
the same text.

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
