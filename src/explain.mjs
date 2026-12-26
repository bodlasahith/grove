#!/usr/bin/env node
// Grove — reverse query: "what notes explain this code?"
// Usage: node src/explain.mjs <grove.json> <file-or-symbol-substring>

import fs from 'node:fs';
import path from 'node:path';

const [, , groveArg, needle, ...extra] = process.argv;
if (!groveArg || !needle || extra.length) {
  console.error('usage: grove explain <grove.json> <file-or-symbol-substring>');
  process.exit(1);
}
let g;
try { g = JSON.parse(fs.readFileSync(path.resolve(groveArg), 'utf8')); }
catch (e) { console.error(`grove explain: can't read ${groveArg}: ${e.code === 'ENOENT' ? 'no such file (run `grove build` first)' : e.message}`); process.exit(1); }
const q = needle.toLowerCase();

const hits = g.edges.filter(
  (e) => (e.dst_file && e.dst_file.toLowerCase().includes(q)) ||
         (e.dst_label && e.dst_label.toLowerCase().includes(q))
);

if (hits.length === 0) {
  console.log(`No notes reference "${needle}".`);
  process.exit(0);
}

// group by note
const byNote = new Map();
for (const e of hits) {
  const note = e.src.replace('note::', '');
  if (!byNote.has(note)) byNote.set(note, []);
  byNote.get(note).push(e);
}

console.log(`\nNotes that explain code matching "${needle}":\n`);
for (const [note, es] of [...byNote.entries()].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`  ${note}`);
  for (const e of es) {
    console.log(`      -> ${e.dst_label}  [${e.dst_file}]  (conf ${e.confidence}, via \`${e.via}\`)`);
  }
}
