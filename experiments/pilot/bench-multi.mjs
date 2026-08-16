// Pilot — run the graph-vs-vector benchmark across many repos and aggregate.
//
// For each repo: join generated questions with note-derived gold (gold_files = the code
// the note is about; why_note = the note), then run BOTH retrievers (shipped core) over
// that repo's freshly-built grove-graph.json. Corpus is read live from the just-cloned
// repo, so graph and text are coherent (no snapshot drift). Recall is the fair metric —
// both seed from question text; why-note hit is grove's thesis.
//
// Usage: node bench-multi.mjs <workspaceDir> [--budget 1800]

import fs from 'node:fs';
import path from 'node:path';
import { loadContext, vectorRetrieve, graphRetrieve } from '../../src/retrieve.mjs';

const W = process.argv[2];
if (!W) { console.error('usage: node bench-multi.mjs <workspaceDir> [--budget N]'); process.exit(1); }
const bIdx = process.argv.indexOf('--budget');
const BUDGET = bIdx >= 0 ? parseInt(process.argv[bIdx + 1], 10) : 1800;
const REPOS = fs.readdirSync(path.join(W, 'questions')).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', ''));

function scoreOne(r, gold) {
  const retSet = new Set(r.chunks.map((c) => c.file));
  const goldHit = gold.gold_files.filter((f) => retSet.has(f)).length;
  const recall = gold.gold_files.length ? goldHit / gold.gold_files.length : 0;
  const whyHit = retSet.has(gold.why_note) ? 1 : 0;
  const relevant = new Set([...gold.gold_files, gold.why_note]);
  let sig = 0; for (const c of r.chunks) if (relevant.has(c.file)) sig += c.tokens;
  return { recall, whyHit, density: r.tokens ? sig / r.tokens : 0 };
}

const rows = [];        // per-question
const perRepo = {};
for (const repo of REPOS) {
  const cand = JSON.parse(fs.readFileSync(path.join(W, `${repo}-candidates.json`), 'utf8'));
  const qs = JSON.parse(fs.readFileSync(path.join(W, 'questions', `${repo}.json`), 'utf8'));
  const goldByNote = new Map(cand.map((c) => [c.note_id, { gold_files: c.gold_files, why_note: c.note_path }]));
  const graphPath = path.join(W, repo, 'graphify-out', 'grove-graph.json');
  const ctx = loadContext({ graphPath });
  const inCorpus = new Set(ctx.files);

  const repoRows = [];
  for (const q of qs) {
    const g = goldByNote.get(q.note_id);
    if (!g) continue;
    // only score gold files actually present in this repo's corpus (fair to both sides)
    const gold_files = g.gold_files.filter((f) => inCorpus.has(f));
    if (!gold_files.length) continue;
    const gold = { gold_files, why_note: g.why_note };
    const v = scoreOne(vectorRetrieve(ctx, q.question, BUDGET), gold);
    const gr = scoreOne(graphRetrieve(ctx, q.question, BUDGET), gold);
    const row = { repo, note: q.note_id.replace('note::', ''), v, g: gr };
    rows.push(row); repoRows.push(row);
  }
  perRepo[repo] = repoRows;
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const agg = (rs, side) => ({
  n: rs.length,
  recall: mean(rs.map((r) => r[side].recall)),
  why: mean(rs.map((r) => r[side].whyHit)),
  density: mean(rs.map((r) => r[side].density)),
});
const pc = (x) => (x * 100).toFixed(0).padStart(3) + '%';

console.log(`\nGrove pilot — graph vs vector across ${REPOS.length} OSS repos  (budget ${BUDGET}, ${rows.length} questions)\n`);
console.log('  repo         n   recall(v/g)   why-note(v/g)   density(v/g)');
for (const repo of REPOS) {
  const rs = perRepo[repo]; if (!rs.length) { console.log(`  ${repo.padEnd(11)}  0   (no scorable questions)`); continue; }
  const v = agg(rs, 'v'), g = agg(rs, 'g');
  console.log(`  ${repo.padEnd(11)} ${String(rs.length).padStart(2)}   ${pc(v.recall)} / ${pc(g.recall)}   ${pc(v.why)} / ${pc(g.why)}   ${pc(v.density)} / ${pc(g.density)}`);
}
const V = agg(rows, 'v'), G = agg(rows, 'g');
console.log('  ' + '-'.repeat(62));
console.log(`  ${'OVERALL'.padEnd(11)} ${String(rows.length).padStart(2)}   ${pc(V.recall)} / ${pc(G.recall)}   ${pc(V.why)} / ${pc(G.why)}   ${pc(V.density)} / ${pc(G.density)}`);
console.log(`\n  recall: parity expected (same seed) · why-note: vector≈0 vs graph (the thesis)`);

fs.writeFileSync(path.join(W, 'pilot-results.json'), JSON.stringify({ budget: BUDGET, overall: { vector: V, graph: G }, perRepo: Object.fromEntries(REPOS.map((r) => [r, { vector: agg(perRepo[r], 'v'), graph: agg(perRepo[r], 'g') }])), rows }, null, 2));
