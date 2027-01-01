// Grove — retrieval core (Phase 2).
//
// The ONE implementation of grove's context retrieval, shared by the `grove context`
// CLI, the MCP server, and the experiment harness — so the thing we benchmark is
// exactly the thing that ships. Parameterized by repo: no hardcoded paths.
//
// The method (proven in experiments/RESULTS.md): seed from TF-IDF cosine (the same
// signal a vector search would use), then TRAVERSE the fused code+notes graph to reach
// (a) the design note/rationale that explains the seeded code via grove's `mentions`
// edges, and (b) 1-hop structural neighbors (calls/contains/imports). Equal code recall
// to vector, but it also surfaces the "why" that vector structurally misses.

import fs from 'node:fs';
import path from 'node:path';

// ---------- tokenizer (shared by seeding + indexing) ----------
const STOP = new Set(('the a an and or of to in for on with is are be this that it as at by from '
  + 'we you it its into via not no if then else when how why what which where who does do done '
  + 'can will just only also our your their his her they them use used using can const let var '
  + 'function return import export from default true false null undefined new async await').split(/\s+/));

function stem(t) {
  if (t.length > 5 && t.endsWith('ing')) return t.slice(0, -3);
  if (t.length > 4 && t.endsWith('es')) return t.slice(0, -2);
  if (t.length > 4 && t.endsWith('s') && !t.endsWith('ss')) return t.slice(0, -1);
  return t;
}
export function tokenize(text) {
  const out = [];
  const push = (t) => { if (t.length >= 2 && !STOP.has(t)) out.push(stem(t)); };
  for (const raw of (text.toLowerCase().match(/[a-z0-9_]+/g) || [])) for (const part of raw.split('_')) push(part);
  for (const m of text.match(/[A-Za-z][a-z]+|[A-Z]{2,}/g) || []) push(m.toLowerCase());
  return out;
}

export const estTokens = (s) => Math.ceil(s.length / 4);
const MAX_CHUNK_TOKENS = 320;
const capText = (t) => (t.length > MAX_CHUNK_TOKENS * 4 ? t.slice(0, MAX_CHUNK_TOKENS * 4) : t);

// ---------- default graph resolution ----------
// A tool for *any* repo should target the repo you're in, not a baked-in path. Prefer
// an explicit path, then the current repo's graphify-out, then $GROVE_GRAPH. No silent
// fallback to some other project's graph.
export function resolveGraphPath(explicit) {
  if (explicit) return path.resolve(explicit);
  const local = path.resolve('graphify-out/grove-graph.json');
  if (fs.existsSync(local)) return local;
  if (process.env.GROVE_GRAPH) return path.resolve(process.env.GROVE_GRAPH);
  throw new Error('no grove graph found. Pass --graph <grove-graph.json>, set $GROVE_GRAPH, '
    + 'or run from a repo with graphify-out/grove-graph.json (build it: grove build, or graphify . --code-only '
    + '&& grove-link . graphify-out/graph.json && grove-merge graphify-out/graph.json graphify-out/grove.json).');
}

// Read + parse a grove graph file, turning ENOENT / bad JSON into a one-line error
// (callers print e.message) instead of a raw stack trace.
export function readGraph(graphPath) {
  let text;
  try { text = fs.readFileSync(graphPath, 'utf8'); }
  catch (e) { throw new Error(`can't read graph ${graphPath}: ${e.code === 'ENOENT' ? 'no such file' : e.message} (build it with: grove build)`); }
  let graph;
  try { graph = JSON.parse(text); }
  catch { throw new Error(`graph ${graphPath} is not valid JSON (rebuild it with: grove build)`); }
  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.links || graph.edges)) {
    throw new Error(`graph ${graphPath} has no nodes/links (rebuild it with: grove build)`);
  }
  return graph;
}

// ---------- repo context: load graph + corpus once, cache derived structures ----------
// `corpus` (optional): a { relPath: fileContents } map. When given, file text is read
// from it instead of disk — used by the benchmark to pin a frozen snapshot so results
// are reproducible regardless of the source repo's live working tree.
export function loadContext({ graphPath, repoRoot, corpus = null } = {}) {
  if (!graphPath) throw new Error('loadContext: graphPath is required');
  graphPath = path.resolve(graphPath);
  // graphify-out/ conventionally sits at the repo root
  repoRoot = repoRoot ? path.resolve(repoRoot) : path.resolve(path.dirname(graphPath), '..');
  const graph = readGraph(graphPath);

  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const adj = new Map();
  const push = (m, k, v) => (m.get(k) || m.set(k, []).get(k)).push(v);
  for (const l of graph.links) {
    push(adj, l.source, { to: l.target, rel: l.relation });
    push(adj, l.target, { to: l.source, rel: l.relation });
  }
  const nodesByFile = new Map();
  const files = new Set();
  for (const n of graph.nodes) {
    // code + note extensions grove understands (kept in sync with link.mjs CODE_EXT;
    // chunking/tokenizing is language-agnostic, so widening this is safe)
    if (n.source_file && /\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|rb|php|c|cc|cpp|h|hpp|cs|kt|swift|scala|sql|json|md|rst|txt)$/i.test(n.source_file)) {
      push(nodesByFile, n.source_file, n);
      files.add(n.source_file);
    }
  }
  return { graph, repoRoot, graphPath, corpus, byId, adj, nodesByFile, files: [...files].sort(), _lines: new Map(), _index: null };
}

function fileLines(ctx, rel) {
  if (ctx._lines.has(rel)) return ctx._lines.get(rel);
  let lines = [];
  if (ctx.corpus) {
    // frozen snapshot: only what's in the map exists (null for anything else)
    if (Object.prototype.hasOwnProperty.call(ctx.corpus, rel)) lines = ctx.corpus[rel].split('\n');
  } else {
    try { lines = fs.readFileSync(path.join(ctx.repoRoot, rel), 'utf8').split('\n'); } catch { /* not on disk */ }
  }
  ctx._lines.set(rel, lines);
  return lines;
}

function chunkFile(ctx, rel, { window = 45, overlap = 12 } = {}) {
  const lines = fileLines(ctx, rel);
  if (!lines.length) return [];
  const chunks = [];
  const step = Math.max(1, window - overlap);
  for (let start = 0; start < lines.length; start += step) {
    const end = Math.min(lines.length, start + window);
    const text = capText(lines.slice(start, end).join('\n'));
    if (text.trim()) chunks.push({ file: rel, startLine: start + 1, endLine: end, text, tokens: estTokens(text) });
    if (end >= lines.length) break;
  }
  return chunks;
}

function nodeChunk(ctx, node, { window = 45 } = {}) {
  const rel = node.source_file;
  if (!rel) return null;
  const lines = fileLines(ctx, rel);
  if (!lines.length) return null;
  let start = 0;
  const loc = node.source_location;
  if (loc && /^L?(\d+)$/i.test(loc)) start = Math.max(0, parseInt(loc.replace(/^L/i, ''), 10) - Math.floor(window / 3));
  const end = Math.min(lines.length, start + window);
  const text = capText(lines.slice(start, end).join('\n'));
  if (!text.trim()) return null;
  return { file: rel, startLine: start + 1, endLine: end, text, tokens: estTokens(text) };
}

// All corpus chunks (45-line windows), cached on the ctx. Exposed so an alternate
// retriever (e.g. a dense-embedding baseline) can score the *identical* chunks — the
// only way a TF-IDF-vs-dense comparison is fair.
export function corpusChunks(ctx) {
  if (!ctx._chunks) {
    const chunks = [];
    for (const f of ctx.files) for (const c of chunkFile(ctx, f)) {
      chunks.push({ file: c.file, startLine: c.startLine, endLine: c.endLine, text: c.text, tokens: c.tokens });
    }
    ctx._chunks = chunks;
  }
  return ctx._chunks;
}

// ---------- TF-IDF cosine (the shared seed signal + the vector baseline) ----------
function buildIndex(ctx) {
  const chunks = corpusChunks(ctx).map((c) => ({ ...c }));
  const df = new Map();
  for (const c of chunks) {
    c.tf = new Map();
    for (const t of tokenize(c.text)) c.tf.set(t, (c.tf.get(t) || 0) + 1);
    for (const t of c.tf.keys()) df.set(t, (df.get(t) || 0) + 1);
  }
  const N = chunks.length;
  const idf = new Map();
  for (const [t, d] of df) idf.set(t, Math.log((N + 1) / (d + 0.5)));
  for (const c of chunks) {
    let norm = 0; c.vec = new Map();
    for (const [t, f] of c.tf) { const w = (1 + Math.log(f)) * (idf.get(t) || 0); c.vec.set(t, w); norm += w * w; }
    c.norm = Math.sqrt(norm) || 1;
  }
  return { chunks, idf };
}
function queryVec(question, idf) {
  const tf = new Map();
  for (const t of tokenize(question)) tf.set(t, (tf.get(t) || 0) + 1);
  const vec = new Map(); let norm = 0;
  for (const [t, f] of tf) { const w = (1 + Math.log(f)) * (idf.get(t) || 0); if (w > 0) { vec.set(t, w); norm += w * w; } }
  return { vec, norm: Math.sqrt(norm) || 1 };
}
function cosine(q, c) {
  let dot = 0;
  const [small, big] = q.vec.size < c.vec.size ? [q.vec, c.vec] : [c.vec, q.vec];
  for (const [t, w] of small) { const o = big.get(t); if (o) dot += w * o; }
  return dot / (q.norm * c.norm);
}
export function scoredChunks(ctx, question) {
  if (!ctx._index) ctx._index = buildIndex(ctx);
  const q = queryVec(question, ctx._index.idf);
  return ctx._index.chunks
    .map((c) => ({ file: c.file, startLine: c.startLine, endLine: c.endLine, tokens: c.tokens, score: cosine(q, c) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
}

// ---------- vector baseline (for the experiment) ----------
export function vectorRetrieve(ctx, question, budget = 1800) {
  const out = []; let used = 0; const seen = new Set();
  for (const c of scoredChunks(ctx, question)) {
    const k = c.file + ':' + c.startLine;
    if (seen.has(k)) continue;
    if (used + c.tokens > budget && out.length) break;
    seen.add(k);
    out.push({ file: c.file, startLine: c.startLine, endLine: c.endLine, tokens: c.tokens, score: +c.score.toFixed(4), via: 'code' });
    used += c.tokens;
    if (used >= budget) break;
  }
  return { method: 'vector', chunks: out, tokens: used };
}

// ---------- graph retrieval: seed from cosine, then traverse grove's edges ----------
const STRUCT = { contains: 0.6, calls: 0.7, imports_from: 0.5, method: 0.6, references: 0.6, uses: 0.55, indirect_call: 0.5, extends: 0.55 };
const EXPLAIN_REL = { mentions: 1.0, rationale_for: 0.9, cites: 0.7, references: 0.5, conceptually_related_to: 0.5 };
const EXPLAINER = new Set(['note', 'document', 'rationale']);

export function graphRetrieve(ctx, question, budget = 1800, { maxExplainers = 2, seedRanking = null } = {}) {
  const { byId, adj, nodesByFile } = ctx;

  // seed: top relevant files. Default signal is TF-IDF cosine (same as the vector
  // baseline); pass `seedRanking` (a [{file,score}] list sorted desc) to seed from a
  // different signal — e.g. dense embeddings — isolating traversal as the only variable.
  const SEED_FILES = 8;
  const ranking = seedRanking || scoredChunks(ctx, question);
  const seedFileScore = new Map();
  for (const c of ranking) {
    if (!seedFileScore.has(c.file)) seedFileScore.set(c.file, c.score * 10);
    if (seedFileScore.size >= SEED_FILES) break;
  }
  if (seedFileScore.size === 0) return { method: 'graph', chunks: [], tokens: 0, seeds: 0 };

  const score = new Map();
  for (const [file, s] of seedFileScore) for (const n of nodesByFile.get(file) || []) score.set(n.id, s);

  // spread 1 hop over code structure (max, not sum, so neighbors don't inflate)
  const DECAY = 0.5;
  for (const [id, s] of [...score.entries()]) {
    const nbrs = (adj.get(id) || []).filter((e) => STRUCT[e.rel] != null);
    const deg = Math.max(1, nbrs.length);
    for (const { to, rel } of nbrs) {
      const add = (s * STRUCT[rel] * DECAY) / Math.sqrt(deg);
      if (add < 0.05) continue;
      score.set(to, Math.max(score.get(to) || 0, add));
    }
  }

  // per-file code score = strongest node (no node-count inflation)
  const fileScore = new Map();
  const bump = (n, val) => {
    const f = fileScore.get(n.source_file) || { s: 0, best: null };
    if (val > f.s) f.s = val;
    if (!f.best || val > f.best.score) f.best = { node: n, score: val };
    fileScore.set(n.source_file, f);
  };
  // notes/rationale can rank on their OWN cosine relevance too (not only via code-reach),
  // so a conceptual doc that directly answers the query isn't structurally suppressed.
  // `bump` takes the max, so a note's final score = max(direct relevance, reach-from-code):
  // grove's edge-reach still wins where the note shares no vocabulary with the query.
  const DIRECT_NOTE_WEIGHT = 0.9;
  for (const [id, s] of score) {
    const n = byId.get(id);
    if (!n || !n.source_file) continue;
    bump(n, EXPLAINER.has(n.file_type) ? s * DIRECT_NOTE_WEIGHT : s);
  }

  // explicit explainer reach: note/rationale that explains activated code (grove's point)
  const EXPLAIN_BOOST = 0.9; // < 1: note ranks just below its code — supplement, not replacement
  const reach = new Map();
  for (const l of ctx.graph.links) {
    const relW = EXPLAIN_REL[l.relation];
    if (relW == null) continue;
    const a = byId.get(l.source), b = byId.get(l.target);
    if (!a || !b) continue;
    const exp = EXPLAINER.has(a.file_type) ? a : EXPLAINER.has(b.file_type) ? b : null;
    const code = exp === a ? b : exp === b ? a : null;
    if (!exp || !code || !exp.source_file) continue;
    const act = score.get(code.id);
    if (!act) continue;
    reach.set(exp, Math.max(reach.get(exp) || 0, act * relW));
  }
  for (const [exp, r] of reach) bump(exp, r * EXPLAIN_BOOST);

  const ranked = [...fileScore.entries()].sort((a, b) => b[1].s - a[1].s);
  const out = []; let used = 0, exp = 0;
  for (const [, f] of ranked) {
    const isExp = EXPLAINER.has(f.best.node.file_type);
    if (isExp && exp >= maxExplainers) continue;
    const c = nodeChunk(ctx, f.best.node);
    if (!c) continue;
    if (used + c.tokens > budget && out.length) break;
    if (isExp) exp++;
    out.push({ file: c.file, startLine: c.startLine, endLine: c.endLine, tokens: c.tokens, text: c.text, score: +f.s.toFixed(3), via: f.best.node.file_type, label: f.best.node.label });
    used += c.tokens;
    if (used >= budget) break;
  }
  return { method: 'graph', chunks: out, tokens: used, seeds: seedFileScore.size };
}

// ---------- assemble retrieved chunks into agent-ready context ----------
// `freshTags` (optional): Map<noteFile, string> of freshness annotations to append to a
// note's heading (e.g. "⚠ may be stale …"). Computed by the caller (context.mjs / mcp.mjs)
// so this core stays git-free and byte-identical for the benchmark, which never passes it.
export function assemble(result, { question, freshTags = null } = {}) {
  const lines = [];
  if (question) lines.push(`# Context for: ${question}\n`);
  const notes = result.chunks.filter((c) => EXPLAINER.has(c.via));
  const code = result.chunks.filter((c) => !EXPLAINER.has(c.via));
  const section = (title, chunks) => {
    if (!chunks.length) return;
    lines.push(`## ${title}`);
    for (const c of chunks) {
      const isNote = EXPLAINER.has(c.via);
      const meta = isNote ? ` — ${c.via}${c.label ? `: ${c.label}` : ''}` : '';
      const fresh = isNote && freshTags ? (freshTags.get(c.file) || '') : '';
      lines.push(`\n### ${c.file}:${c.startLine}-${c.endLine}${meta}${fresh}`);
      lines.push('```');
      lines.push(c.text || '');
      lines.push('```');
    }
  };
  if (!result.chunks.length) {
    // say so plainly instead of a blank block, so an agent doesn't read silence as "no such code"
    lines.push('No matching code or notes found for this question.');
    lines.push('Try identifiers or file names instead of prose (e.g. a function or module name), or fewer words.');
    lines.push('If the repo changed recently, run `grove build --update` to refresh the graph.');
  }
  section('Code', code);
  section('Why — notes & rationale', notes);
  lines.push(`\n_${result.chunks.length} sources, ~${result.tokens} tokens, via grove graph traversal._`);
  return lines.join('\n');
}
