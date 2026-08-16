// Grove experiment — the benchmark.
//
// For each gold question, run BOTH retrievers under the SAME token budget and score
// what each one surfaced against the hand-labeled gold. We are NOT asking an LLM to
// answer — we're measuring the raw retrieval quality that would be fed to one, which
// is the honest, deterministic thing to compare.
//
// Metrics (per question, then aggregated):
//   gold recall   — fraction of gold_files that appear anywhere in the retrieved set
//   why-note hit  — did the retrieved set include the design note that explains the "why"
//   signal density— fraction of retrieved tokens that came from a gold/why file (vs noise)
//   tokens-to-gold— tokens spent before the FIRST gold file appears (lower = faster to signal)
//
// Usage: node experiments/bench.mjs [--budget 1800]

import fs from 'node:fs';
import path from 'node:path';
// Benchmark the SHIPPED retrieval core (src/retrieve.mjs), not a fork — the thing we
// measure here is exactly the thing `grove context` / the MCP server run.
import { loadContext, vectorRetrieve, graphRetrieve } from '../src/retrieve.mjs';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const spec = JSON.parse(fs.readFileSync(path.join(HERE, 'questions.json'), 'utf8'));
const bIdx = process.argv.indexOf('--budget');
const BUDGET = bIdx >= 0 ? parseInt(process.argv[bIdx + 1], 10) : spec.budget_tokens;

// PINNED fixture: the Jul-28 waft graph + a frozen corpus snapshot (git c3f8fc7), so the
// benchmark is self-contained and reproducible regardless of waft's live tree. See
// experiments/fixtures/ and the reproducibility note in experiments/README.md.
const FIX = path.join(HERE, 'fixtures');
const ctx = loadContext({
  graphPath: path.join(FIX, 'waft-graph.json'),
  corpus: JSON.parse(fs.readFileSync(path.join(FIX, 'waft-corpus.json'), 'utf8')),
});
const files = ctx.files;
const inCorpus = new Set(files);

// ---- validate gold labels are actually retrievable by SOMEONE (fair test) ----
const problems = [];
for (const q of spec.questions) {
  for (const f of q.gold_files) if (!inCorpus.has(f)) problems.push(`${q.id}: gold not in corpus -> ${f}`);
  if (q.why_note && !inCorpus.has(q.why_note)) problems.push(`${q.id}: why_note not in corpus -> ${q.why_note}`);
}
if (problems.length) { console.error('CORPUS VALIDATION FAILED:\n' + problems.join('\n')); process.exit(1); }

const filesOf = (r) => r.chunks.map((c) => c.file);
function score(r, q) {
  const goldSet = new Set(q.gold_files);
  const relevant = new Set([...q.gold_files, ...(q.why_note ? [q.why_note] : [])]);
  const retFiles = filesOf(r);
  const retSet = new Set(retFiles);
  const goldHit = q.gold_files.filter((f) => retSet.has(f)).length;
  const recall = q.gold_files.length ? goldHit / q.gold_files.length : 0;
  const whyHit = q.why_note ? (retSet.has(q.why_note) ? 1 : 0) : null;
  let signalTok = 0;
  for (const c of r.chunks) if (relevant.has(c.file)) signalTok += c.tokens;
  const density = r.tokens ? signalTok / r.tokens : 0;
  // tokens spent before first gold file appears
  let toGold = 0, found = false;
  for (const c of r.chunks) { if (goldSet.has(c.file)) { found = true; break; } toGold += c.tokens; }
  return { recall, whyHit, density, tokensToGold: found ? toGold : null, retFiles };
}

const rows = [];
for (const q of spec.questions) {
  const v = vectorRetrieve(ctx, q.question, BUDGET);
  const g = graphRetrieve(ctx, q.question, BUDGET);
  rows.push({ q, v: { r: v, s: score(v, q) }, g: { r: g, s: score(g, q) } });
}

// ---- aggregate ----
function agg(pick) {
  const S = rows.map((r) => r[pick].s);
  const mean = (xs) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
  const whyRows = rows.filter((r) => r.q.why_note);
  return {
    recall: mean(S.map((s) => s.recall)),
    whyHitRate: whyRows.length ? mean(whyRows.map((r) => r[pick].s.whyHit)) : null,
    density: mean(S.map((s) => s.density)),
    tokensToGold: mean(S.filter((s) => s.tokensToGold != null).map((s) => s.tokensToGold)),
    goldCovered: S.filter((s) => s.recall > 0).length,
  };
}
const V = agg('v'), G = agg('g');

// ---- console summary ----
const pc = (x) => (x == null ? ' n/a ' : (x * 100).toFixed(0).padStart(3) + '%');
console.log(`\nGrove — graph vs vector retrieval on waft   (budget ${BUDGET} tokens/question, ${spec.questions.length} questions, ${files.length} files)\n`);
console.log('  metric                 vector    graph');
console.log(`  gold recall            ${pc(V.recall)}     ${pc(G.recall)}`);
console.log(`  why-note hit rate      ${pc(V.whyHitRate)}     ${pc(G.whyHitRate)}`);
console.log(`  signal density         ${pc(V.density)}     ${pc(G.density)}`);
console.log(`  tokens-to-first-gold   ${String(Math.round(V.tokensToGold)).padStart(5)}     ${String(Math.round(G.tokensToGold)).padStart(5)}`);
console.log(`  questions w/ any gold   ${String(V.goldCovered).padStart(4)}     ${String(G.goldCovered).padStart(5)}   (of ${rows.length})`);

console.log('\n  per-question (recall | why | density):');
for (const r of rows) {
  const f = (s) => `r${(s.recall * 100).toFixed(0).padStart(3)} w${s.whyHit == null ? '--' : (s.whyHit ? 'Y' : 'n')} d${(s.density * 100).toFixed(0).padStart(3)}`;
  console.log(`    ${r.q.id.padEnd(20)} [${r.q.category.padEnd(10)}]  vec ${f(r.v.s)}   graph ${f(r.g.s)}`);
}

// ---- write RESULTS.md ----
const md = renderMarkdown({ spec, BUDGET, files, rows, V, G });
fs.writeFileSync(path.join(HERE, 'RESULTS.md'), md);
console.log(`\nwrote experiments/RESULTS.md`);

function renderMarkdown({ spec, BUDGET, files, rows, V, G }) {
  const p = (x) => (x == null ? 'n/a' : (x * 100).toFixed(0) + '%');
  const t = (x) => Math.round(x);
  const L = [];
  L.push(`# Grove experiment — graph vs. vector retrieval`);
  L.push('');
  L.push(`**Question:** does traversing grove's fused code+notes graph fetch better agent context, with fewer tokens, than classic vector-space retrieval over the same files?`);
  L.push('');
  L.push(`**Setup.** Corpus = the ${files.length} source files graphify indexed in \`~/Documents/waft\`. Both retrievers get the same ${spec.questions.length} intent-phrased questions, the same tokenizer (camelCase-split, so the vector baseline is *strong*, not a strawman), and the same **${BUDGET}-token budget** per question. Neither calls an LLM — we measure the raw retrieved context, deterministically, against a hand-labeled gold set. The only thing that differs is selection: **vector ranks isolated chunks by cosine similarity; graph spreads activation across grove's edges** (\`calls\`, \`contains\`, \`rationale_for\`, and grove's note→code \`mentions\`).`);
  L.push('');
  L.push(`## Headline`);
  L.push('');
  L.push(`| metric | vector | graph |`);
  L.push(`|---|---|---|`);
  L.push(`| gold-file recall | ${p(V.recall)} | **${p(G.recall)}** |`);
  L.push(`| why-note hit rate | ${p(V.whyHitRate)} | **${p(G.whyHitRate)}** |`);
  L.push(`| signal density (relevant tokens / retrieved) | ${p(V.density)} | **${p(G.density)}** |`);
  L.push(`| tokens to first gold file | ${t(V.tokensToGold)} | **${t(G.tokensToGold)}** |`);
  L.push(`| questions with ≥1 gold file surfaced | ${V.goldCovered}/${rows.length} | **${G.goldCovered}/${rows.length}** |`);
  L.push('');
  L.push(`- **why-note hit rate** is the headline: the fraction of "why" questions where the retriever surfaced the *design note that explains the reasoning*. Vector search can only reach it if it shares vocabulary with the query; the graph reaches it by following grove's \`mentions\` edge from the code the note is about.`);
  L.push(`- **signal density** is the token-efficiency claim: what share of the budget was spent on relevant content vs. noise.`);
  L.push('');
  L.push(`## Per-question`);
  L.push('');
  L.push(`| id | category | recall (v / g) | why-note (v / g) | density (v / g) |`);
  L.push(`|---|---|---|---|---|`);
  for (const r of rows) {
    const w = (s) => s.whyHit == null ? '–' : (s.whyHit ? '✅' : '❌');
    L.push(`| ${r.q.id} | ${r.q.category} | ${p(r.v.s.recall)} / ${p(r.g.s.recall)} | ${w(r.v.s)} / ${w(r.g.s)} | ${p(r.v.s.density)} / ${p(r.g.s.density)} |`);
  }
  L.push('');
  L.push(`## What each retriever surfaced (per question)`);
  L.push('');
  for (const r of rows) {
    L.push(`### ${r.q.id} — _${r.q.question}_`);
    L.push(`gold: ${r.q.gold_files.map((f) => '\`' + f + '\`').join(', ')}${r.q.why_note ? ` · why-note: \`${r.q.why_note}\`` : ' · (no explaining note — control)'}`);
    L.push('');
    const list = (side) => side.r.chunks.slice(0, 6).map((c) => {
      const gold = r.q.gold_files.includes(c.file);
      const why = c.file === r.q.why_note;
      const tag = gold ? ' ⭐' : (why ? ' 💡' : '');
      return `  - \`${c.file}\`:${c.startLine}-${c.endLine}${c.via ? ` _(${c.via})_` : ''}${tag}`;
    }).join('\n');
    L.push(`**vector top:**\n${list(r.v)}`);
    L.push('');
    L.push(`**graph top:**\n${list(r.g)}`);
    L.push('');
  }
  L.push(`---`);
  L.push(`_Reproduce: \`node experiments/bench.mjs\`. ⭐ = gold answer file, 💡 = explaining note._`);
  return L.join('\n');
}
