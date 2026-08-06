// Grove experiment — shared corpus: load the exact files the graph knows about,
// chunk them, and tokenize. Both retrievers (vector + graph) sit on top of this,
// so the comparison is apples-to-apples: same files, same chunks, same tokenizer,
// same token budget. The ONLY thing that differs is how each one ranks/selects.

import fs from 'node:fs';
import path from 'node:path';

export const WAFT = '/Users/bsahith/Documents/waft';
export const GRAPH = path.join(WAFT, 'graphify-out/grove-graph.json');

// rough token estimate; ~4 chars/token is close enough for a budget knob and is
// applied identically to both sides, so any bias cancels.
export const estTokens = (s) => Math.ceil(s.length / 4);

// cap any single retrieved region so one dense file (e.g. a long markdown note) can't
// swallow the whole budget. Applied identically on both sides.
export const MAX_CHUNK_TOKENS = 320;
export function capText(text) {
  const max = MAX_CHUNK_TOKENS * 4;
  return text.length > max ? text.slice(0, max) : text;
}

const STOP = new Set(('the a an and or of to in for on with is are be this that it as at by from '
  + 'we you it its into via not no if then else when how why what which where who does do done '
  + 'can will just only also our your their his her they them use used using can const let var '
  + 'function return import export from default true false null undefined new async await').split(/\s+/));

// light stemmer so "connection"/"connections" and "event"/"events" unify. Applied on
// BOTH sides, so it strengthens the vector baseline just as much as the graph seeds.
function stem(t) {
  if (t.length > 5 && t.endsWith('ing')) return t.slice(0, -3);
  if (t.length > 4 && t.endsWith('es')) return t.slice(0, -2);
  if (t.length > 4 && t.endsWith('s') && !t.endsWith('ss')) return t.slice(0, -1);
  return t;
}

// split camelCase / snake_case / kebab so "getEventConnections" -> get event connections.
// This HELPS the vector baseline (more surface to match on) — we want it to be strong.
export function tokenize(text) {
  const out = [];
  const push = (t) => { if (t.length >= 2 && !STOP.has(t)) out.push(stem(t)); };
  for (const raw of (text.toLowerCase().match(/[a-z0-9_]+/g) || [])) {
    for (const part of raw.split('_')) push(part);
  }
  // recover camelCase boundaries from the ORIGINAL casing
  for (const m of text.match(/[A-Za-z][a-z]+|[A-Z]{2,}/g) || []) push(m.toLowerCase());
  return out;
}

// salient query terms: distinctive words worth seeding a graph search from
export function salientTerms(question) {
  const seen = new Set();
  const out = [];
  for (const t of tokenize(question)) {
    if (t.length >= 3 && !seen.has(t)) { seen.add(t); out.push(t); }
  }
  return out;
}

// ---- corpus: the distinct source files referenced by the graph ----
export function corpusFiles(graph) {
  const files = new Set();
  for (const n of graph.nodes) {
    if (n.source_file && /\.(ts|tsx|js|jsx|mjs|py|sql|json|md)$/i.test(n.source_file)) {
      files.add(n.source_file);
    }
  }
  return [...files].sort();
}

// read a file's lines (cached); returns [] if unreadable (e.g. gitignored/absent)
const _lines = new Map();
export function fileLines(relFile) {
  if (_lines.has(relFile)) return _lines.get(relFile);
  let lines = [];
  try {
    lines = fs.readFileSync(path.join(WAFT, relFile), 'utf8').split('\n');
  } catch { /* not on disk — skip */ }
  _lines.set(relFile, lines);
  return lines;
}

// chunk a file into overlapping line windows
export function chunkFile(relFile, { window = 45, overlap = 12 } = {}) {
  const lines = fileLines(relFile);
  if (!lines.length) return [];
  const chunks = [];
  const step = Math.max(1, window - overlap);
  for (let start = 0; start < lines.length; start += step) {
    const end = Math.min(lines.length, start + window);
    const text = capText(lines.slice(start, end).join('\n'));
    if (text.trim()) {
      chunks.push({ file: relFile, startLine: start + 1, endLine: end, text, tokens: estTokens(text) });
    }
    if (end >= lines.length) break;
  }
  return chunks;
}

// materialize a source region for a graph node -> a chunk (file head, or a window
// around its declared source_location line). This is how the graph "reads" code.
export function nodeChunk(node, { window = 45 } = {}) {
  const rel = node.source_file;
  if (!rel) return null;
  const lines = fileLines(rel);
  if (!lines.length) return null;
  let start = 0;
  const loc = node.source_location;
  if (loc && /^L?(\d+)$/i.test(loc)) {
    const ln = parseInt(loc.replace(/^L/i, ''), 10);
    start = Math.max(0, ln - Math.floor(window / 3)); // a little context above the decl
  }
  const end = Math.min(lines.length, start + window);
  const text = capText(lines.slice(start, end).join('\n'));
  if (!text.trim()) return null;
  return { file: rel, startLine: start + 1, endLine: end, text, tokens: estTokens(text), node: node.id, label: node.label };
}

export function loadGraph() {
  return JSON.parse(fs.readFileSync(GRAPH, 'utf8'));
}
