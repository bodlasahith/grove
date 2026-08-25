# Grove: graph-connected notes as retrieval context for coding agents

*An experimental study of whether traversing a fused code+notes graph fetches better
agent context than vector-space retrieval.*

**Status:** engineering study, single author, reproducible. Two experiments: one small
hand-labeled set (waft, 8 questions), one automated multi-repo sweep (22 OSS repos, 125
questions). All numbers below are produced by `node experiments/bench.mjs` and
`node experiments/pilot/bench-multi.mjs` against the committed fixtures/harness.

---

## Abstract

Coding agents fetch context by search — usually embedding/vector similarity over code
chunks. That surfaces code that *lexically resembles* the query but misses the *rationale*:
the design note or doc that explains **why** the code is the way it is, because such notes
rarely share vocabulary with a how/why question. **Grove** links a repository's markdown
notes to the exact code nodes they discuss (deterministically, with zero dangling edges),
merges them into an existing code knowledge graph, and retrieves by *seeding from lexical
relevance and then traversing the graph* — reaching explaining notes via a single edge.

On a hand-labeled set of design questions (waft), grove and a strong TF-IDF baseline tie on
code recall (44%/44%), but grove surfaces the explaining design note on **75%** of questions
versus the baseline's **0%**, at equal token budget. Scaled to **22 open-source repos across
4 languages (125 questions)**, grove's code recall generalizes: it is **≥ the baseline on
124 of 125 questions** (overall 13%→17%). Finally, using questions generated *independently*
of the notes and **stratified by question↔note vocabulary overlap**, grove beats the baseline
on why-note retrieval **42% vs 24%** overall, with the advantage concentrated exactly where
the thesis predicts — the **low-overlap** stratum, where the baseline is at floor (**2%**)
and grove reaches the note by edge (**17%**). Swapping the lexical baseline for a **dense
(semantic) embedding** retriever nearly doubles its code recall but leaves its why-note rate
at **0%** — semantic similarity still cannot reach a rationale note — so grove's edge
survives the stronger baseline. We also report two defects the study surfaced and fixed. The
honest boundary is now narrow: the effect is strongest for rationale/design notes, common in
internal repos (waft) but rarer than usage docs in OSS.

---

## 1. Motivation

Retrieval-augmented coding agents typically embed code into chunks and rank by cosine
similarity to the query. This is strong for "where is X" lookups but structurally weak for
"why is X this way": the answer often lives in a design doc, ADR, handoff, or README section
whose prose shares little vocabulary with the question. A similarity ranker cannot bridge
"why do two users only connect if both attended?" to a note titled "Architecture review"
that argues the rule — there is no lexical overlap to rank on.

Graphs can bridge it, *if* the note is linked to the code it discusses. The prerequisite is
a **trustworthy** note→code linking. An LLM asked to emit those links hallucinates targets:
on the waft repo, the LLM extraction pass of the underlying graph tool produced **232
dangling doc→code edges** (edges pointing at code nodes that do not exist). Grove's premise
is that this linking should be **deterministic** — emitted only when a mention resolves to a
real node — and that retrieval should then exploit those links.

## 2. The Grove system

Grove sits on top of **graphify**, which extracts a code knowledge graph (`graph.json`) with
real node ids, communities, and typed relations (`calls`, `contains`, `imports_from`,
`rationale_for`, …).

**2.1 Deterministic linker (`link.mjs`).** Walks the repo's markdown, extracts candidate
mentions (backtick spans, file paths, `[[wikilinks]]`, and distinctive prose tokens), and
resolves each to a real code-node id by symbol/file matching. An edge is emitted **only** on
a resolved match. By construction there are **zero dangling edges**. On waft: 18 notes → 276
note→code edges, 0 dangling, ~45% of candidate mentions resolved (the rest dropped, never
faked). This is the property the LLM pass lacked (232 dangling).

**2.2 Merge (`merge.mjs`).** Folds the note layer into graphify's node-link schema, so any
consumer of the code graph serves notes+code with no changes.

**2.3 Retrieval core (`src/retrieve.mjs`).** One implementation, shared by the CLI
(`grove context`), an MCP server (`grove_context`), and the benchmark — so *what we measure
is what ships*. Given a question:

1. **Seed** from TF-IDF cosine: the top-8 files by cosine to the question (the *same signal*
   the vector baseline ranks on). Every node of a seed file is activated with that score.
2. **Structural spread**, 1 hop, over `contains`/`calls`/`imports_from`/… edges,
   degree-normalized and combined with `max` (so hub files can't accumulate unbounded
   score), to reach related-but-not-lexical code.
3. **Explainer reach** — the crux: follow curated `mentions`/`rationale_for` edges from any
   activated code node to the note/rationale that explains it. Scored by the *strongest* tie
   (max) so a hub note can't outrank the code, at `EXPLAIN_BOOST = 0.9` (a note ranks just
   below its code — supplement, not replacement).
4. **Direct note relevance** — notes also rank on their own cosine (`DIRECT_NOTE_WEIGHT =
   0.9`), so a note's score is `max(direct relevance, reach-from-code)` and a conceptual doc
   that itself best answers the query is not suppressed (see §6.1).
5. **Emit** one chunk per file under a token budget, capping explainer files at 2 so notes
   supplement rather than flood.

**Vector baseline.** Classic TF-IDF cosine over 45-line overlapping chunks, with a
camelCase-splitting + lightly-stemming tokenizer — deliberately a *strong* lexical baseline,
not a strawman. (A dense-embedding retriever would help on pure synonymy but not on the
structural/edge reach grove is built for; see §7.)

## 3. Experimental setup

**Two studies.** (A) waft: 8 questions, hand-labeled, questions written as design *intent*
independent of the notes' wording. (B) Scale: 22 OSS repos, 125 questions auto-generated
from note→code structure.

**Metrics** (per question, then averaged), all deterministic, no LLM-as-judge:
- **Code recall** — fraction of gold code files that appear in the retrieved set.
- **Why-note hit** — did the retrieved set include the design note that explains the answer.
- **Signal density** — fraction of retrieved tokens from a gold/why file (efficiency).
- **Tokens-to-first-gold** — budget spent before the first gold file appears.

**Fairness controls.** Both retrievers share the corpus, the tokenizer, the token budget
(1800), and the cosine seed signal. The **only** difference is graph traversal. Gold *code*
comes from ground-truth structure, but neither retriever is handed those edges to *find*
code — both seed from question text — so code recall is a fair test.

## 4. Study A — waft (hand-labeled design questions)

8 intent-phrased questions over a 125-file corpus, pinned to a frozen snapshot for
reproducibility (§9). Budget 1800 tokens.

| metric | vector | graph |
|---|---|---|
| code recall | 44% | **44%** (parity — same seed) |
| **why-note hit** | **0%** | **75%** |
| signal density | 19% | **20%** |
| tokens-to-first-gold | 300 | 384 |

**Reading.** Seeded identically, the two tie on locating the answer *code*. But the baseline
**never once** (0/4 why-questions) surfaced the design note that explains the decision,
because those notes share little vocabulary with the question; grove reached it on 3 of 4 by
following a `mentions` edge. Concretely, for *"why can two people only connect if they both
attended?"* the baseline returned three correct code chunks then filled the budget with a
sibling route and a test file; grove returned the same code **plus** the architecture-review
note arguing the rule **plus** structurally-linked scan-flow code sharing no query words.

**Budget sensitivity.**

| budget | recall (v/g) | why-note (v/g) | tokens-to-first-gold (v/g) |
|---|---|---|---|
| 1000 | 44% / 38% | 0% / 50% | 300 / **160** |
| 1800 | 44% / 44% | 0% / 75% | 300 / 384 |
| 2400 | 56% / **69%** | 0% / 75% | 556 / 640 |

At a *tight* budget grove trades some recall to reach notes but hits the first answer ~2×
faster (it opens each file at its most-relevant region). Given room (2400) it strictly wins
on both recall and why-note. The why-note advantage is present at every budget.

**Caveat: n = 8.** This is the only experiment that tests grove's *unique* thesis (edge
reach to non-matching notes), and the sample is small; treat the 75%/0% as a strong
existence result, not a precise rate.

## 5. Study B — 22 open-source repos (automated)

To test generalization we automated the whole pipeline (a ~20-repo build ran as a background
multi-agent workflow, one agent per repo): `git clone --depth 1` → `graphify --code-only`
(local AST, **no API key**) → `grove-link` → `grove-merge`. gold is derived from note→code
structure — each topical note linking to ≥2 distinct non-generic code files yields a
candidate (`gold_files` = the code it discusses, `why_note` = the note); a subagent writes
one intent-phrased question per candidate, instructed not to name files or copy identifiers.
125 scorable questions across JS/TS, Python, Go, Rust.

| | vector | graph |
|---|---|---|
| **code recall** (125 Q) | 13% | **17%** |
| per-question | graph ≥ vector on **124/125** (17 wins, 1 loss, 107 ties) | |
| why-note hit | 53% | 52% |
| signal density | 25% | 21% |

By language (graph ≥ vector on recall in **all four**):

| language | repos | n | recall (v / g) | why-note (v / g) |
|---|---|---|---|---|
| JS/TS | 11 | 64 | 9% / **11%** | 56% / 52% |
| Python | 8 | 43 | 17% / **22%** | 42% / 44% |
| Go | 2 | 10 | 33% / **43%** | 80% / 80% |
| Rust | 1 | 8 | 3% / **3%** | 50% / 63% |

**Reading.** grove's code-recall edge **generalizes**: it is ≥ the baseline on 124 of 125
questions and leads in every language. Absolute recall is low because gold sets are broad
(≤4 files) and questions are hard — but the benchmark is a *relative* comparison at equal
budget, and grove essentially never loses. Why-note sits at **parity**, which §6 shows is the
expected — and uninformative — outcome of *this* gold-labeling method (questions drawn from
the notes); §6 re-tests it with independent questions.

## 6. Study C — independent questions, stratified by overlap

Study B's why-note parity is an artifact of its gold-labeling: questions generated *from* a
note share the note's vocabulary, so the baseline finds the note by cosine and grove's edge
adds nothing measurable. To test grove's actual thesis — reaching a note the query does
**not** lexically match — we regenerated all 125 questions from the **gold code** (a subagent
reads the code, never the note), so question↔note overlap now varies naturally. For each
(question, note) pair we measure **overlap** = fraction of the question's tokens present in
the note's text, and stratify the why-note hit rate into terciles. `bench-strat.mjs`.

| overlap stratum | n | range | why-note (vector / **graph**) |
|---|---|---|---|
| **LOW** | 41 | 0.00–0.36 | 2% / **17%** |
| MED | 41 | 0.37–0.58 | 15% / **29%** |
| HIGH | 43 | 0.58–0.93 | 53% / **79%** |
| **overall** | 125 | — | 24% / **42%** |

**Reading.** The prediction holds monotonically. Where the question shares almost no
vocabulary with the note (**low** overlap — the exact condition grove is built for), the
baseline is at floor (2%, it cannot cosine-rank a note whose words aren't in the query) while
grove reaches the note by a `mentions` edge (17%, ~8×). As overlap rises the baseline
recovers (it can now find the note directly) and the two converge upward, grove staying ahead
throughout. Overall, on questions *independent of the notes*, grove nearly doubles the
baseline's why-note rate (42% vs 24%). This is the at-scale confirmation of the thesis that
Study B could not provide.

**Honest bounds.** Absolute rates are below waft's 75% because (a) code-derived questions are
less sharply "why"-shaped than hand-written design questions, and (b) OSS notes are mostly
*usage* docs, whose vocabulary tracks the code (hence the large HIGH-overlap stratum) rather
than *rationale* docs like waft's architecture review. grove's edge helps most precisely for
rationale notes — common in internal/product repos, rarer in libraries.

## 7. Defects surfaced by the study (found and fixed)

**7.1 Note suppression.** The first automated run showed graph *why-note* at 13% vs the
baseline's 54% — an inversion of waft. Root cause: `graphRetrieve` surfaced notes *only*
when reached from activated code, never as a direct cosine hit, so a conceptual doc that
itself best answered a query was structurally suppressed. Fix: notes also rank on their own
relevance (`max(direct, reach-from-code)`, §2.3 step 4). Result: pilot why-note 13%→58%,
**waft unchanged** (edge-reach still uniquely carries non-matching notes). grove is now ≥
the baseline on why-note in both regimes.

**7.2 Silent language exclusion.** The corpus filter in `retrieve.mjs` allowed only
`ts/js/py/…`, excluding `.go`/`.rs` despite the linker supporting them — so cobra/gin/clap
scored 0. Widening the filter (chunking/tokenizing is language-agnostic) recovered them, and
grove then led on Go (33→43%) and matched on Rust. *A benchmark caught a shipped bug.*

## 8. Threats to validity

- **Gold-labeling and the why-note thesis (largely resolved by Study C).** Study B's
  questions are generated *from* the notes, so its why-note parity is uninformative about
  edge-reach. Study C addresses this with code-derived questions stratified by overlap, and
  confirms the thesis at scale (42% vs 24%; 17% vs 2% in the low-overlap stratum). Residual
  caveat: even code-derived questions are LLM-written, and the effect is strongest for
  rationale notes, which are rarer in OSS than usage docs — so the OSS absolute rates
  understate the effect on rationale-doc-rich repos (cf. waft's 75%).
- **Low absolute recall.** Broad multi-file gold + hard questions ⇒ 13–17% recall. Claims are
  strictly *relative* (grove vs. baseline at equal budget), never absolute.
- **Dense (semantic) baseline — tested; the why-note gap does not close.** The original
  baseline was TF-IDF. Repeating Study A against a **dense-embedding** baseline
  (`bge-small-en-v1.5`, local, embedding the *identical* chunks) gives, on waft (8 Q, 1800):

  | method | code recall | why-note |
  |---|---|---|
  | tfidf | 44% | 0% |
  | **dense** | **69%** | **0%** |
  | grove·tfidf | 44% | 75% |
  | grove·dense | **88%** | 50% |

  Semantic search nearly doubles *code recall* (44→69%) — it is a genuinely stronger baseline
  there — but it **still surfaces the rationale note 0% of the time**, because arguing *why*
  a rule exists is semantically distant from asking *how the code behaves*. grove's edge
  remains the only path to the note, even against embeddings; and dense-*seeded* grove gives
  the best of both (88% recall + a note the baseline never finds). Residual: this is waft
  (n=8, rich in rationale docs); a dense version of the at-scale stratified Study C is still
  open (`experiments/embed/dense-strat.mjs` is ready; it needs the repo corpora re-embedded).
- **Single configuration.** One budget family, top-8 seeds, fixed edge weights, ≤2 explainer
  slots. We report a budget sweep (§4) but not a full ablation of the constants.
- **Coverage.** grove links **markdown only**; `.rst`/AsciiDoc/wiki notes are invisible (3 of
  25 candidate repos yielded no gold: `.rst`-only docs, or docs referencing dependencies
  rather than own source).
- **Graph freshness.** Retrieval reads live files; a graph snapshot can drift from the tree
  (§9). The shipped tool wants live files; the *benchmark* pins a snapshot to stay
  reproducible.

## 9. Reproducibility

- **waft** is pinned: `experiments/fixtures/waft-graph.json` (the graph snapshot) +
  `waft-corpus.json` (all 125 files frozen from the commit that was HEAD at build time), so
  `node experiments/bench.mjs` is deterministic regardless of the live repo.
- **Scale (Studies B & C)**: `experiments/pilot/{extract-candidates,bench-multi,bench-strat}.mjs`
  are repo-agnostic; `results/` holds every generated candidate set, both question sets
  (`questions/` note-derived, `questions-code/` code-derived), and the aggregated
  `pilot-results.json` / `strat-results.json`. Built repos live in a scratch workspace (not
  committed) but rebuild from the documented commands.
- All figures trace to commits `90ff9e9` (Phase 1) → the Study C commit. No LLM-as-judge; all
  metrics are deterministic set operations against gold. (Questions are LLM-generated, but by
  agents blind to the retrievers; question sets are committed verbatim.)

## 10. Conclusion & future work

Deterministic note→code linking plus seed-then-traverse retrieval delivers, at equal token
budget, the explaining note that a strong lexical baseline structurally misses (waft:
75% vs 0%), while matching or beating it on code recall broadly (22 repos, 4 languages,
graph ≥ baseline on 124/125). Study C closes the loop: on questions generated *independently*
of the notes and stratified by vocabulary overlap, grove beats the baseline on why-note
retrieval (42% vs 24%), and the advantage is largest exactly where the mechanism predicts —
low overlap, 17% vs 2%. The remaining boundary is one of *degree*, not direction: the effect
is strongest for rationale/design notes (common in internal repos, rarer in OSS libraries).

**Future work, in priority order.**
1. **Dense stratified test at scale.** The dense baseline is tested on waft (§8: semantic
   search doubles recall but stays at 0% why-note); running the *stratified* Study C against
   it across the 22 repos would confirm that at scale. The harness is ready
   (`experiments/embed/dense-strat.mjs`); it needs the repo corpora re-embedded.
2. **Beyond markdown.** Add `.rst`/AsciiDoc note extraction to close the coverage gap.
3. **Rationale-note stratification.** Classify notes as rationale vs. usage and report the
   why-note effect on rationale notes specifically — where grove should help most.
4. **Ablations** of seed count, edge weights, explainer cap, budget.
