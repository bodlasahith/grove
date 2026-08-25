// Stratified why-note test, dense edition. Same design as bench-strat (code-derived
// questions, stratified by question<->note vocabulary overlap) but adds the SEMANTIC
// baseline and dense-seeded grove. The question: in the low-overlap stratum, can a dense
// retriever find the note that lexical search can't — or does it still take grove's edge?
//
// Usage: node dense-strat.mjs <workspaceDir> [--budget 1800]

import fs from 'node:fs';
import path from 'node:path';
import { loadContext, vectorRetrieve, graphRetrieve, tokenize } from '../../src/retrieve.mjs';
import { denseRetrieve, denseGrove } from './dense-retrieve.mjs';

const W = process.argv[2];
if (!W) { console.error('usage: node dense-strat.mjs <workspaceDir>'); process.exit(1); }
const bIdx = process.argv.indexOf('--budget');
const BUDGET = bIdx >= 0 ? parseInt(process.argv[bIdx + 1], 10) : 1800;
const QDIR = path.join(W, 'questions-code');
const REPOS = fs.readdirSync(QDIR).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', ''));

const tokset = (s) => new Set(tokenize(s || ''));
function overlap(qText, noteText) {
  const q = tokset(qText), n = tokset(noteText);
  if (!q.size) return 0;
  let hit = 0; for (const t of q) if (n.has(t)) hit++;
  return hit / q.size;
}
const hitWhy = (result, why) => new Set(result.chunks.map((c) => c.file)).has(why) ? 1 : 0;
const recall = (result, gold) => { const s = new Set(result.chunks.map((c) => c.file)); return gold.filter((f) => s.has(f)).length / gold.length; };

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
  let n = 0;
  for (const q of qs) {
    const g = goldByNote.get(q.note_id);
    if (!g || !inCorpus.has(g.why_note)) continue;
    const gold = g.gold_files.filter((f) => inCorpus.has(f));
    if (!gold.length) continue;
    let noteText = ''; try { noteText = fs.readFileSync(path.join(W, repo, g.why_note), 'utf8'); } catch { continue; }
    const ov = overlap(q.question, noteText);
    const tf = vectorRetrieve(ctx, q.question, BUDGET);
    const de = await denseRetrieve(ctx, q.question, BUDGET);
    const gd = await denseGrove(ctx, q.question, BUDGET);
    pairs.push({
      repo, overlap: ov,
      why: { tfidf: hitWhy(tf, g.why_note), dense: hitWhy(de, g.why_note), groveDense: hitWhy(gd, g.why_note) },
      recall: { dense: recall(de, gold), groveDense: recall(gd, gold) },
    });
    n++;
  }
  delete ctx._denseEmb; // free this repo's embeddings before the next
  console.error(`  ${repo}: ${n} pairs`);
}

pairs.sort((a, b) => a.overlap - b.overlap);
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const pc = (xs) => (mean(xs) * 100).toFixed(0).padStart(3) + '%';
const t = Math.floor(pairs.length / 3);
const strata = [['LOW ', pairs.slice(0, t)], ['MED ', pairs.slice(t, 2 * t)], ['HIGH', pairs.slice(2 * t)]];

console.log(`\nGrove — dense stratified why-note test   ${pairs.length} pairs, ${REPOS.length} repos, budget ${BUDGET}, bge-small\n`);
console.log('  stratum   n    why-note:  tfidf / dense / grove·dense');
for (const [name, ps] of strata) {
  if (!ps.length) continue;
  const lo = ps[0].overlap, hi = ps[ps.length - 1].overlap;
  console.log(`  ${name}  ${String(ps.length).padStart(3)}  ${lo.toFixed(2)}-${hi.toFixed(2)}   ${pc(ps.map((p) => p.why.tfidf))} / ${pc(ps.map((p) => p.why.dense))} / ${pc(ps.map((p) => p.why.groveDense))}`);
}
console.log('  ' + '-'.repeat(60));
console.log(`  OVERALL ${String(pairs.length).padStart(4)}          ${pc(pairs.map((p) => p.why.tfidf))} / ${pc(pairs.map((p) => p.why.dense))} / ${pc(pairs.map((p) => p.why.groveDense))}`);
console.log(`  recall (dense baseline / grove·dense): ${pc(pairs.map((p) => p.recall.dense))} / ${pc(pairs.map((p) => p.recall.groveDense))}`);

fs.writeFileSync(path.join(W, 'strat-dense-results.json'), JSON.stringify({ budget: BUDGET, n: pairs.length, pairs }, null, 2));
console.error('wrote strat-dense-results.json');
