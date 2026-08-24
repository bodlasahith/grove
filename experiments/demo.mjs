#!/usr/bin/env node
// Grove demo — the thesis, made concrete. Runs the SAME question through plain
// vector search and through grove's graph retrieval, side by side, on the pinned waft
// fixture (self-contained + deterministic). The point to see: both find the answer
// code, but only grove also surfaces the design NOTE that explains *why* the code is
// that way — the note plain search can't reach because it shares no words with the query.
//
//   node experiments/demo.mjs                 # flagship question
//   node experiments/demo.mjs --id qr-generation
//   node experiments/demo.mjs --q "how does the mobile app authenticate?"
//   node experiments/demo.mjs --json          # machine-readable (used by the explainer page)

import fs from 'node:fs';
import path from 'node:path';
import { loadContext, vectorRetrieve, graphRetrieve } from '../src/retrieve.mjs';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const FIX = path.join(HERE, 'fixtures');
const spec = JSON.parse(fs.readFileSync(path.join(HERE, 'questions.json'), 'utf8'));

const argv = process.argv.slice(2);
const flag = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
const asJson = argv.includes('--json');
const budget = parseInt(flag('--budget') || '1800', 10);

// pick the question: --q "..." (freeform), --id <id>, or default to the flagship
let q = flag('--q');
let gold = [], why = null, label = null;
if (!q) {
  const id = flag('--id') || 'why-both-attended';
  const item = spec.questions.find((x) => x.id === id);
  if (!item) { console.error(`no question id "${id}". ids: ${spec.questions.map((x) => x.id).join(', ')}`); process.exit(1); }
  q = item.question; gold = item.gold_files; why = item.why_note; label = item.id;
}

const ctx = loadContext({
  graphPath: path.join(FIX, 'waft-graph.json'),
  corpus: JSON.parse(fs.readFileSync(path.join(FIX, 'waft-corpus.json'), 'utf8')),
});

const tag = (f, via) => (gold.includes(f) ? 'code' : (f === why ? 'why' : (via === 'code' ? 'other' : 'note')));
function shape(result) {
  return result.chunks.map((c) => ({ file: c.file, lines: `${c.startLine}-${c.endLine}`, kind: tag(c.file, c.via) }));
}
const vec = shape(vectorRetrieve(ctx, q, budget));
const gr = shape(graphRetrieve(ctx, q, budget));

const foundWhy = (rows) => why && rows.some((r) => r.kind === 'why');
const out = {
  question: q, id: label, gold_files: gold, why_note: why, budget,
  vector: { rows: vec, found_code: vec.some((r) => r.kind === 'code'), found_why: foundWhy(vec) },
  grove: { rows: gr, found_code: gr.some((r) => r.kind === 'code'), found_why: foundWhy(gr) },
};

if (asJson) { console.log(JSON.stringify(out, null, 2)); process.exit(0); }

// ---- pretty side-by-side ----
const C = { reset: '\x1b[0m', dim: '\x1b[2m', bold: '\x1b[1m', green: '\x1b[32m', yellow: '\x1b[33m', gray: '\x1b[90m' };
const mark = { code: `${C.green}●${C.reset} code `, why: `${C.yellow}★${C.reset} WHY  `, note: `${C.gray}○${C.reset} note `, other: `${C.gray}·${C.reset} …   ` };
const line = (r) => `   ${mark[r.kind]} ${r.file}:${r.lines}`;

console.log(`\n${C.bold}Question:${C.reset} ${q}`);
console.log(`${C.dim}(equal ${budget}-token budget · pinned waft fixture · ● = answer code, ★ = the "why" note)${C.reset}\n`);
console.log(`${C.bold}▟ PLAIN SEARCH (vector similarity)${C.reset}`);
vec.forEach((r) => console.log(line(r)));
console.log(`   ${C.dim}→ found the code: ${out.vector.found_code ? 'yes' : 'no'} · found the WHY note: ${out.vector.found_why ? 'yes' : `${C.yellow}no${C.reset}${C.dim}`}${C.reset}\n`);
console.log(`${C.bold}▟ GROVE (graph retrieval)${C.reset}`);
gr.forEach((r) => console.log(line(r)));
console.log(`   ${C.dim}→ found the code: ${out.grove.found_code ? 'yes' : 'no'} · found the WHY note: ${out.grove.found_why ? `${C.green}yes${C.reset}${C.dim}` : 'no'}${C.reset}\n`);

if (why && out.grove.found_why && !out.vector.found_why) {
  console.log(`${C.bold}${C.green}▟ The difference:${C.reset} both found the code, but only grove surfaced ${C.yellow}${why}${C.reset} —`);
  console.log(`  the note that explains *why*, which plain search misses because it shares no words with the question.\n`);
}
