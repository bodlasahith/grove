// Grove — stratified why-note test.
//
// Tests grove's CORE thesis at scale: when a question shares little vocabulary with the
// note that explains the answer, can the graph still reach that note (via a `mentions`
// edge) where a vector search cannot? Questions here are CODE-DERIVED (generated from the
// gold code, not the note), so their overlap with the note's prose varies naturally.
//
// For each (question, note) pair we measure the OVERLAP of the question's vocabulary with
// the note's text (fraction of question tokens present in the note), then STRATIFY the
// why-note hit rate by overlap. Prediction: in the LOW-overlap stratum graph >> vector;
// in the HIGH-overlap stratum they converge (vector can find the note directly).
//
// Usage: node bench-strat.mjs <workspaceDir> [--budget 1800]

import fs from 'node:fs';
import path from 'node:path';
import { loadContext, vectorRetrieve, graphRetrieve, tokenize } from '../../src/retrieve.mjs';

const W = process.argv[2];
if (!W) { console.error('usage: node bench-strat.mjs <workspaceDir> [--budget N]'); process.exit(1); }
const bIdx = process.argv.indexOf('--budget');
const BUDGET = bIdx >= 0 ? parseInt(process.argv[bIdx + 1], 10) : 1800;
const QDIR = path.join(W, 'questions-code');
const REPOS = fs.readdirSync(QDIR).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', ''));

const tokset = (s) => new Set(tokenize(s || ''));
function overlap(qText, noteText) {
  const q = tokset(qText), n = tokset(noteText);
  if (!q.size) return 0;
  let hit = 0; for (const t of q) if (n.has(t)) hit++;
  return hit / q.size; // fraction of question vocab present in the note
}

const pairs = [];
for (const repo of REPOS) {
  let qs, cand;
  try {
    qs = JSON.parse(fs.readFileSync(path.join(QDIR, `${repo}.json`), 'utf8'));
    cand = JSON.parse(fs.readFileSync(path.join(W, `${repo}-candidates.json`), 'utf8'));
  } catch { continue; }
  const goldByNote = new Map(cand.map((c) => [c.note_id, { gold_files: c.gold_files, why_note: c.note_path }]));
  const ctx = loadContext({ graphPath: path.join(W, repo, 'graphify-out', 'grove-graph.json') });
  const inCorpus = new Set(ctx.files);
  for (const q of qs) {
    const g = goldByNote.get(q.note_id);
    if (!g || !inCorpus.has(g.why_note)) continue;
    const gold_files = g.gold_files.filter((f) => inCorpus.has(f));
    if (!gold_files.length) continue;
    let noteText = '';
    try { noteText = fs.readFileSync(path.join(W, repo, g.why_note), 'utf8'); } catch { continue; }
    const ov = overlap(q.question, noteText);
    const vHit = new Set(vectorRetrieve(ctx, q.question, BUDGET).chunks.map((c) => c.file)).has(g.why_note) ? 1 : 0;
    const gr = graphRetrieve(ctx, q.question, BUDGET);
    const gHit = new Set(gr.chunks.map((c) => c.file)).has(g.why_note) ? 1 : 0;
    const gRecall = gold_files.filter((f) => new Set(gr.chunks.map((c) => c.file)).has(f)).length / gold_files.length;
    pairs.push({ repo, note: g.why_note, overlap: ov, vHit, gHit, gRecall });
  }
}

pairs.sort((a, b) => a.overlap - b.overlap);
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const pc = (x) => (x * 100).toFixed(0).padStart(3) + '%';

// stratify into terciles by overlap
const n = pairs.length, t = Math.floor(n / 3);
const strata = [
  ['LOW  overlap', pairs.slice(0, t)],
  ['MED  overlap', pairs.slice(t, 2 * t)],
  ['HIGH overlap', pairs.slice(2 * t)],
];

console.log(`\nGrove — stratified why-note test (code-derived questions)   budget ${BUDGET}, ${n} pairs, ${REPOS.length} repos\n`);
console.log('  stratum         n   overlap-range   why-note(v / g)   graph-recall');
for (const [name, ps] of strata) {
  if (!ps.length) continue;
  const lo = ps[0].overlap, hi = ps[ps.length - 1].overlap;
  console.log(`  ${name}  ${String(ps.length).padStart(3)}   ${lo.toFixed(2)}–${hi.toFixed(2)}      ${pc(mean(ps.map((p) => p.vHit)))} / ${pc(mean(ps.map((p) => p.gHit)))}        ${pc(mean(ps.map((p) => p.gRecall)))}`);
}
console.log('  ' + '-'.repeat(68));
console.log(`  ${'OVERALL'.padEnd(13)} ${String(n).padStart(3)}                  ${pc(mean(pairs.map((p) => p.vHit)))} / ${pc(mean(pairs.map((p) => p.gHit)))}`);
console.log(`\n  prediction: graph >> vector in LOW overlap (edge-reach); converge in HIGH (vector finds note directly)`);

fs.writeFileSync(path.join(W, 'strat-results.json'), JSON.stringify({ budget: BUDGET, n, pairs }, null, 2));
