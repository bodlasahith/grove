#!/usr/bin/env node
// Grove — merge the note layer into graphify's code graph (same node-link schema),
// so the existing graphify MCP server can serve notes+code together with no tool changes.
//
// Usage: node src/merge.mjs <graph.json> <grove.json> [--out grove-graph.json]

import fs from 'node:fs';
import path from 'node:path';
import { parseOut, readJson } from './pipeline-args.mjs';

const USAGE = 'usage: grove merge <graph.json> <grove.json> [--out grove-graph.json]';
const [, , graphArg, groveArg, ...rest] = process.argv;
if (!graphArg || !groveArg || graphArg.startsWith('--') || groveArg.startsWith('--')) {
  console.error(USAGE);
  process.exit(1);
}
const graphPath = path.resolve(graphArg);
const grovePath = path.resolve(groveArg);
const outPath = parseOut('merge', USAGE, rest) || path.join(path.dirname(graphPath), 'grove-graph.json');

const graph = readJson('merge', graphPath);
const grove = readJson('merge', grovePath);

const existing = new Set(graph.nodes.map((n) => n.id));

// group grove edges by note so we can pick each note's home community
const edgesByNote = new Map();
for (const e of grove.edges) {
  if (!existing.has(e.dst)) continue; // never introduce a dangling endpoint
  if (!edgesByNote.has(e.src)) edgesByNote.set(e.src, []);
  edgesByNote.get(e.src).push(e);
}

function dominantCommunity(edges) {
  const c = new Map();
  for (const e of edges) if (e.dst_community != null) c.set(e.dst_community, (c.get(e.dst_community) || 0) + 1);
  let best = null, n = -1;
  for (const [k, v] of c) if (v > n) { best = k; n = v; }
  return best;
}

let addedNodes = 0, addedEdges = 0;
for (const note of grove.note_nodes) {
  const es = edgesByNote.get(note.id) || [];
  if (es.length === 0) continue;              // only add notes that actually link to code
  graph.nodes.push({
    id: note.id,
    label: note.label,
    norm_label: (note.label || '').toLowerCase(),
    file_type: 'note',
    source_file: note.path,
    source_location: null,
    community: dominantCommunity(es),
    _origin: 'grove',
  });
  existing.add(note.id);
  addedNodes++;
  for (const e of es) {
    graph.links.push({
      source: e.src,
      target: e.dst,
      relation: 'mentions',
      confidence: e.confidence >= 0.95 ? 'EXTRACTED' : 'INFERRED',
      confidence_score: e.confidence,
      source_file: note.path,
      source_location: null,
      weight: e.confidence,
      _origin: 'grove',
    });
    addedEdges++;
  }
}

if (graph.graph && typeof graph.graph === 'object') graph.graph.grove_merged = true;
fs.writeFileSync(outPath, JSON.stringify(graph));
console.log(`merged: +${addedNodes} note nodes, +${addedEdges} note->code edges`);
console.log(`total: ${graph.nodes.length} nodes, ${graph.links.length} edges`);
console.log(`wrote ${outPath}`);
