#!/usr/bin/env node
// Grove — `grove stats`: a one-screen summary of the built graph, and a live re-check of
// grove's core promise (0 dangling edges): every edge must point at nodes that exist.
// Read-only.
//
//   grove stats                      # ./graphify-out/grove-graph.json (or $GROVE_GRAPH)
//   grove stats --graph <g> [--json] # exit 1 if any edge is dangling

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolveGraphPath, readGraph } from './retrieve.mjs';

export function graphStats(graph) {
  const nodes = graph.nodes || [];
  const edges = graph.links || graph.edges || [];
  const ids = new Set(nodes.map((n) => n.id));
  const notes = nodes.filter((n) => n.file_type === 'note');
  const noteIds = new Set(notes.map((n) => n.id));
  const noteEdges = edges.filter((e) => noteIds.has(e.source) && e.relation === 'mentions');
  const dangling = edges.filter((e) => !ids.has(e.source) || !ids.has(e.target));
  const linked = new Set(noteEdges.map((e) => e.source));
  return {
    nodes: nodes.length,
    code: nodes.filter((n) => n.file_type === 'code').length,
    notes: notes.length,
    edges: edges.length,
    noteEdges: noteEdges.length,
    notesWithoutLinks: notes.filter((n) => !linked.has(n.id)).map((n) => n.source_file || n.id),
    dangling: dangling.length,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const USAGE = 'usage: grove stats [--graph <path>] [--json]';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--graph') {
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) { console.error(`grove stats: --graph needs a value\n${USAGE}`); process.exit(1); }
      i++;
    } else if (argv[i] !== '--json') { console.error(`grove stats: unknown option '${argv[i]}'\n${USAGE}`); process.exit(1); }
  }
  const gi = argv.indexOf('--graph');
  let graphPath;
  try { graphPath = resolveGraphPath(gi >= 0 ? argv[gi + 1] : undefined); }
  catch (e) { console.error('grove stats: ' + e.message); process.exit(1); }
  let s;
  try { s = graphStats(readGraph(graphPath)); }
  catch (e) { console.error('grove stats: ' + e.message); process.exit(1); }
  if (argv.includes('--json')) console.log(JSON.stringify(s, null, 2));
  else {
    console.log(`\nGrove — graph stats   (${graphPath})\n`);
    console.log(`  nodes:  ${s.nodes}  (${s.code} code, ${s.notes} notes)`);
    console.log(`  edges:  ${s.edges}  (${s.noteEdges} note→code)`);
    console.log(s.dangling === 0
      ? `  ✓ 0 dangling edges — every edge points at a real node`
      : `  ✗ ${s.dangling} dangling edge(s) — rebuild with \`grove build\``);
    if (s.notesWithoutLinks.length) {
      console.log(`\n  ${s.notesWithoutLinks.length} note(s) link to no code (they won't surface in \`grove context\`):`);
      for (const f of s.notesWithoutLinks) console.log(`    ${f}`);
    }
  }
  process.exit(s.dangling ? 1 : 0);
}
