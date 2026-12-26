#!/usr/bin/env node
// Grove — Phase 1: deterministic note<->code linker.
//
// Reads a graphify graph.json (code nodes already extracted, with real ids) and the
// repo's markdown notes, then links notes to code by resolving the symbol/file mentions
// inside each note to actual code-node ids. It ONLY emits an edge when a mention resolves
// to a real node — so the output never dangles (the failure mode of the LLM pass, which
// produced 232 dangling doc->code edges on this same repo).
//
// Usage: node src/link.mjs <repoDir> <graph.json> [--out grove.json]

import fs from 'node:fs';
import path from 'node:path';
import { parseOut, readJson } from './pipeline-args.mjs';
import { buildCodeIndex, resolveMention, isNoteFile } from './link-core.mjs';

const USAGE = 'usage: grove link <repoDir> <graph.json> [--out grove.json]';
const [, , repoArg, graphArg, ...rest] = process.argv;
if (!repoArg || !graphArg || repoArg.startsWith('--') || graphArg.startsWith('--')) {
  console.error(USAGE);
  process.exit(1);
}
const repo = path.resolve(repoArg);
const graphPath = path.resolve(graphArg);
const outPath = parseOut('link', USAGE, rest) || path.join(path.dirname(graphPath), 'grove.json');
if (!fs.existsSync(repo)) { console.error(`grove link: no such directory: ${repo}`); process.exit(1); }

const SKIP_DIRS = new Set(['node_modules', '.git', 'graphify-out', 'build', 'dist', '.next', 'ios', 'coverage']);

// ---------- load code nodes from graphify graph.json ----------
const graph = readJson('link', graphPath);
const codeNodes = graph.nodes.filter((n) => n.file_type === 'code');

// resolution index (shared with the incremental write-back in note.mjs)
const index = buildCodeIndex(codeNodes);
const commOf = new Map(graph.nodes.map((n) => [n.id, n.community]));

// ---------- collect markdown notes ----------
function walk(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name), acc);
    } else if (isNoteFile(e.name)) {
      acc.push(path.join(dir, e.name));
    }
  }
  return acc;
}
const notes = walk(repo);

// ---------- mention extraction (regexes live in link-core.mjs) ----------
const RE_BACKTICK = /`([^`\n]{2,60})`/g;
const RE_WIKILINK = /\[\[([^\]]{1,80})\]\]/g;
const RE_PATH = /\b((?:[\w.-]+\/){1,}[\w.-]+\.[a-z]{1,5})(?::L?(\d+))?/gi;
const RE_FILENAME = /\b([\w.-]+\.(?:ts|tsx|js|jsx|mjs|py|go|rs|sql|json))\b/gi;   // bare filename, no path
const RE_PROSE = /\b([A-Za-z_][A-Za-z0-9_]{3,})\b/g;                              // any word-ish token
// a prose token is only trusted as a code mention if it's distinctive: has an internal
// capital (camelCase/PascalCase) or is long-ish — never a plain short lowercase word.
const distinctive = (t) => /[a-z][A-Z]/.test(t) || /^[A-Z][a-z]+[A-Z]/.test(t) || t.length >= 7;
const bySymbol = index.bySymbol;
const norm = (s) => s.toLowerCase().replace(/\(\)$/, '').replace(/[^a-z0-9_]/g, '');

function relId(absFile) {
  return path.relative(repo, absFile).replace(/\\/g, '/');
}
function noteId(absFile) {
  return 'note::' + relId(absFile);
}
function titleOf(text, absFile) {
  const m = text.match(/^#\s+(.+)$/m);
  if (m) return m[1].trim();
  // reStructuredText: a title is a line underlined (and optionally overlined) by punctuation
  const r = text.match(/^([^\s=\-~^"'`#*+:.][^\n]{0,100})\n([=\-~^"'`#*+:.])\2{2,}\s*$/m);
  return r ? r[1].trim() : path.basename(absFile);
}

// mention resolution (resolveMention) is imported from link-core.mjs, and takes the
// index as its second arg — the batch loop below passes it in.

// ---------- build the note layer ----------
const noteNodes = [];
const edges = [];
const wikilinks = [];           // [[..]] targets (note-to-note / concept)
let candidateCount = 0, unresolved = 0;
const perNote = [];

for (const abs of notes) {
  const text = fs.readFileSync(abs, 'utf8');
  const nid = noteId(abs);
  noteNodes.push({ id: nid, kind: 'note', label: titleOf(text, abs), path: relId(abs), provenance: 'note' });

  const seen = new Set();      // dedupe (note,codeNode) pairs
  let resolvedHere = 0;
  const candidates = [];

  let m;
  RE_BACKTICK.lastIndex = 0;
  while ((m = RE_BACKTICK.exec(text))) candidates.push(m[1]);
  RE_PATH.lastIndex = 0;
  while ((m = RE_PATH.exec(text))) candidates.push(m[1]);
  RE_FILENAME.lastIndex = 0;
  while ((m = RE_FILENAME.exec(text))) candidates.push(m[1]);
  RE_PROSE.lastIndex = 0;
  while ((m = RE_PROSE.exec(text))) { if (distinctive(m[1]) && bySymbol.has(norm(m[1]))) candidates.push(m[1]); }
  RE_WIKILINK.lastIndex = 0;
  while ((m = RE_WIKILINK.exec(text))) { wikilinks.push({ from: nid, to: m[1].trim() }); }

  for (const c of candidates) {
    candidateCount++;
    const res = resolveMention(c, index);
    if (res.length === 0) { unresolved++; continue; }
    for (const r of res) {
      const ekey = nid + '->' + r.node.id;
      if (seen.has(ekey)) continue;
      seen.add(ekey);
      edges.push({
        src: nid, dst: r.node.id, rel: r.rel,
        provenance: 'note', confidence: r.confidence, kind: r.kind,
        via: c, dst_label: r.node.label, dst_file: r.node.source_file,
        dst_community: commOf.get(r.node.id),
      });
      resolvedHere++;
    }
  }
  perNote.push({ note: relId(abs), links: resolvedHere });
}

// ---------- output ----------
const out = {
  meta: {
    repo, generated_from: relId(graphPath),
    notes: noteNodes.length, code_nodes: codeNodes.length,
    note_code_edges: edges.length, wikilinks: wikilinks.length,
    candidate_mentions: candidateCount, unresolved_mentions: unresolved,
    dangling_edges: 0, // by construction — we only emit resolved edges
  },
  note_nodes: noteNodes, edges, wikilinks,
};
fs.writeFileSync(outPath, JSON.stringify(out, null, 2));

// ---------- report ----------
const pct = candidateCount ? ((candidateCount - unresolved) / candidateCount * 100).toFixed(0) : '0';
console.log(`\nGrove Phase 1 — deterministic note<->code linker`);
console.log(`  notes:            ${noteNodes.length}`);
console.log(`  code nodes:       ${codeNodes.length}`);
console.log(`  note->code edges: ${edges.length}  (dangling: 0, by construction)`);
console.log(`  mentions:         ${candidateCount} candidates, ${candidateCount - unresolved} resolved (${pct}%), ${unresolved} ignored (never emitted as edges)`);
console.log(`  [[wikilinks]]:    ${wikilinks.length}`);

console.log(`\n  Notes by links formed:`);
for (const p of perNote.sort((a, b) => b.links - a.links)) {
  if (p.links > 0) console.log(`    ${String(p.links).padStart(3)}  ${p.note}`);
}

// headline: cross-community bridges (note in one place -> code elsewhere) = the value
const bridges = edges
  .filter((e) => e.kind === 'file' || e.confidence >= 0.95)
  .slice(0, 12);
console.log(`\n  Sample deterministic note->code bridges (high confidence):`);
for (const e of bridges.slice(0, 10)) {
  const note = e.src.replace('note::', '');
  console.log(`    ${note}  --mentions-->  ${e.dst_label}  [${e.dst_file}]  (via \`${e.via}\`)`);
}
console.log(`\n  wrote ${path.relative(process.cwd(), outPath)}`);
