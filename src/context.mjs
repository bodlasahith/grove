#!/usr/bin/env node
// Grove — `grove context "<question>"`: fetch agent-ready context by graph traversal.
//
// Seeds from lexical relevance, then walks grove's fused graph to return the answer code
// PLUS the design notes/rationale that explain it (and structurally-linked neighbors) —
// the "why" a vector search misses. Prints markdown for a human/agent, or --json for
// programmatic use (e.g. the MCP server).
//
// Usage:
//   node src/context.mjs "<question>" [--graph <grove-graph.json>] [--repo <dir>] [--budget N] [--json] [--vector]
//
// Default graph: ./graphify-out/grove-graph.json in the current repo, else $GROVE_GRAPH.
// --repo is inferred from the graph path (the parent of graphify-out/).

import { loadContext, resolveGraphPath, graphRetrieve, vectorRetrieve, assemble } from './retrieve.mjs';
import { freshnessFor, staleTag } from './freshness.mjs';

// parse: value flags take the next arg; boolean flags stand alone; everything else is
// part of the question (so an unquoted multi-word question still works).
const VALUE_FLAGS = new Set(['--graph', '--repo', '--budget']);
const BOOL_FLAGS = new Set(['--json', '--vector', '--no-fresh']);
const opts = {}; const words = [];
for (let i = 0; i < process.argv.length - 2; i++) {
  const a = process.argv[i + 2];
  if (VALUE_FLAGS.has(a)) { opts[a.slice(2)] = process.argv[++i + 2]; }
  else if (BOOL_FLAGS.has(a)) { opts[a.slice(2)] = true; }
  else words.push(a);
}
const question = words.join(' ').trim();
if (!question) {
  console.error('usage: grove context "<question>" [--graph <path>] [--repo <dir>] [--budget N] [--json] [--vector]');
  process.exit(1);
}

const repoRoot = opts.repo;
const budget = parseInt(opts.budget || '1800', 10);
const has = (name) => opts[name];

let graphPath;
try { graphPath = resolveGraphPath(opts.graph); }
catch (e) { console.error(e.message); process.exit(1); }

const ctx = loadContext({ graphPath, repoRoot });
const result = has('vector')
  ? vectorRetrieve(ctx, question, budget)
  : graphRetrieve(ctx, question, budget);

// freshness: flag any surfaced note whose linked code changed since the note was written
// (default on; --no-fresh skips the git check). Only the notes actually returned are checked.
let fresh = null;
if (!has('no-fresh')) {
  try {
    fresh = freshnessFor({ graph: ctx.graph, repoRoot: ctx.repoRoot, noteFiles: result.chunks.map((c) => c.file) });
  } catch { fresh = null; }
}
const freshTags = fresh && fresh.size ? new Map([...fresh].map(([f, v]) => [f, staleTag(v)])) : null;

if (has('json')) {
  const chunks = result.chunks.map((c) => {
    const f = fresh && fresh.get(c.file);
    return f && (f.status === 'stale' || f.status === 'missing') ? { ...c, freshness: f.status, changed: f.changed, missing: f.missing } : c;
  });
  console.log(JSON.stringify({ question, method: result.method, tokens: result.tokens, chunks }, null, 2));
} else {
  console.log(assemble(result, { question, freshTags }));
}
