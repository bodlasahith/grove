// Dense-baseline benchmark on the pinned waft fixture. 4-way, same corpus/budget/gold:
//   tfidf        — lexical baseline (the paper's original)
//   dense        — semantic baseline (bge-small embeddings)   <- the new, stronger baseline
//   grove·tfidf  — grove seeded from lexical cosine
//   grove·dense  — grove seeded from dense cosine
// Question: does grove's why-note edge survive against a SEMANTIC baseline?

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadContext, vectorRetrieve, graphRetrieve } from '../../src/retrieve.mjs';
import { denseRetrieve, denseGrove } from './dense-retrieve.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXP = path.join(HERE, '..');
const spec = JSON.parse(fs.readFileSync(path.join(EXP, 'questions.json'), 'utf8'));
const BUDGET = spec.budget_tokens;
const ctx = loadContext({
  graphPath: path.join(EXP, 'fixtures', 'waft-graph.json'),
  corpus: JSON.parse(fs.readFileSync(path.join(EXP, 'fixtures', 'waft-corpus.json'), 'utf8')),
});

function score(result, q) {
  const files = new Set(result.chunks.map((c) => c.file));
  const goldHit = q.gold_files.filter((f) => files.has(f)).length;
  return {
    recall: q.gold_files.length ? goldHit / q.gold_files.length : 0,
    why: q.why_note ? (files.has(q.why_note) ? 1 : 0) : null,
  };
}

const methods = {
  tfidf: (q) => vectorRetrieve(ctx, q.question, BUDGET),
  dense: (q) => denseRetrieve(ctx, q.question, BUDGET),
  'grove·tfidf': (q) => graphRetrieve(ctx, q.question, BUDGET),
  'grove·dense': (q) => denseGrove(ctx, q.question, BUDGET),
};

const agg = {};
for (const name of Object.keys(methods)) agg[name] = { recall: [], why: [] };

console.error('embedding corpus + scoring (first run downloads the model)…');
for (const q of spec.questions) {
  for (const [name, fn] of Object.entries(methods)) {
    const s = score(await fn(q), q);
    agg[name].recall.push(s.recall);
    if (s.why != null) agg[name].why.push(s.why);
  }
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const pc = (xs) => (mean(xs) * 100).toFixed(0).padStart(3) + '%';
console.log(`\nGrove — dense vs lexical on waft   (${spec.questions.length} questions, budget ${BUDGET}, model bge-small-en-v1.5)\n`);
console.log('  method         code recall    why-note hit');
for (const name of Object.keys(methods)) {
  console.log(`  ${name.padEnd(12)}   ${pc(agg[name].recall)}          ${pc(agg[name].why)}`);
}
console.log(`\n  baselines: tfidf vs dense · grove seeded from each · does the why-note edge survive a semantic baseline?`);
