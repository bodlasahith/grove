#!/usr/bin/env node
// Grove — one-shot query over the fused code+notes graph (for agents, via Bash).
//   node grove-query.mjs neighbors <label>   -> code + NOTE neighbors of a node
//   node grove-query.mjs explain   <substr>  -> notes that explain code matching substr
//   node grove-query.mjs search    <term>    -> nodes whose label/file matches term
// Graph path: ./graphify-out/grove-graph.json in the current repo, else $GROVE_GRAPH.

import fs from 'node:fs';
import { resolveGraphPath, readGraph } from './retrieve.mjs';

const USAGE = 'usage: grove query neighbors|explain|search <term>';
const SUBS = ['neighbors', 'explain', 'search'];
{
  // Validate before touching the graph: a missing term used to match the first node/every note,
  // and an unknown subcommand printed usage with exit 0, so scripts couldn't tell it failed.
  const [c, ...a] = process.argv.slice(2);
  if (!SUBS.includes(c)) {
    const near = c && SUBS.find((s) => s[0] === c[0] && (s.startsWith(c) || c.startsWith(s) || [...c].filter((ch) => s.includes(ch)).length >= s.length - 2));
    console.error(`grove query: ${c ? `unknown subcommand '${c}'${near ? ` — did you mean '${near}'?` : ''}` : 'missing subcommand'}\n${USAGE}`);
    process.exit(1);
  }
  if (!a.join(' ').trim()) { console.error(`grove query: '${c}' needs a term\n${USAGE}`); process.exit(1); }
}
let GRAPH;
try { GRAPH = resolveGraphPath(); } catch (e) { console.error(`grove query: ${e.message}`); process.exit(1); }
const [cmd, ...args] = process.argv.slice(2);
const term = args.join(' ').toLowerCase();
let g;
try { g = readGraph(GRAPH); } catch (e) { console.error(`grove query: ${e.message}`); process.exit(1); }
const byId = new Map(g.nodes.map((n) => [n.id, n]));
const links = g.links;

function findNode(q) {
  q = q.toLowerCase();
  return g.nodes.find((n) => (n.label || '').toLowerCase() === q)
      || g.nodes.find((n) => (n.id || '').toLowerCase() === q)
      || g.nodes.find((n) => (n.label || '').toLowerCase().includes(q))
      || g.nodes.find((n) => (n.source_file || '').toLowerCase().includes(q));
}

if (cmd === 'neighbors') {
  const n = findNode(term);
  if (!n) { console.log(`no node matching "${term}"`); process.exit(0); }
  console.log(`Neighbors of ${n.label}  [${n.file_type}${n.source_file ? ' · ' + n.source_file : ''}]`);
  const seen = new Set();
  for (const l of links) {
    let other = null, dir = '';
    if (l.source === n.id) { other = byId.get(l.target); dir = '-->'; }
    else if (l.target === n.id) { other = byId.get(l.source); dir = '<--'; }
    if (!other) continue;
    const k = dir + other.id + l.relation;
    if (seen.has(k)) continue; seen.add(k);
    const tag = other.file_type === 'note' ? ' *** NOTE ***' : '';
    console.log(`  ${dir} ${other.label} [${l.relation}]${other.source_file ? ' at=' + other.source_file : ''}${tag}`);
  }
} else if (cmd === 'explain') {
  const hits = links.filter((l) => {
    const dst = byId.get(l.target); const src = byId.get(l.source);
    return src && src.file_type === 'note' && dst &&
      ((dst.source_file || '').toLowerCase().includes(term) || (dst.label || '').toLowerCase().includes(term));
  });
  if (!hits.length) { console.log(`no notes explain "${term}"`); process.exit(0); }
  const byNote = new Map();
  for (const l of hits) {
    const note = byId.get(l.source).label;
    if (!byNote.has(note)) byNote.set(note, []);
    byNote.get(note).push(byId.get(l.target));
  }
  console.log(`Notes explaining code matching "${term}":`);
  for (const [note, dsts] of byNote) {
    console.log(`  NOTE: ${note}`);
    for (const d of [...new Set(dsts.map((x) => x.label + ' [' + x.source_file + ']'))]) console.log(`      -> ${d}`);
  }
} else if (cmd === 'search') {
  const hits = g.nodes.filter((n) => (n.label || '').toLowerCase().includes(term) || (n.source_file || '').toLowerCase().includes(term));
  console.log(`${hits.length} nodes matching "${term}":`);
  for (const n of hits.slice(0, 30)) console.log(`  ${n.label} [${n.file_type}${n.source_file ? ' · ' + n.source_file : ''}]`);
}
