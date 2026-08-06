// Grove experiment — GRAPH retriever.
//
// Design choice that makes this a FAIR test: the graph seeds from the *same* signal
// the vector baseline ranks on — TF-IDF cosine (see scoredChunks). So the entry point
// is identical. The only difference is what happens next: the graph then TRAVERSES
// grove's fused code+notes graph to (a) reach the design note / rationale that
// *explains* the seeded code via grove's note->code `mentions` edges, and (b) pull in
// 1-hop structural neighbors (calls / contains / imports). Vector search can do neither
// — the explaining note shares almost no vocabulary with the query, and a called-but-
// not-mentioned helper won't surface unless it happens to lexically match.
//
// export: graphRetrieve(question, graph, files, budgetTokens) -> ordered chunks

import { nodeChunk } from './corpus.mjs';
import { scoredChunks } from './vector-retrieve.mjs';

export function graphRetrieve(question, graph, files, budgetTokens = 1800) {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));

  // adjacency (undirected — a note->code `mentions` edge must be walkable code->note)
  const adj = new Map();
  for (const l of graph.links) {
    (adj.get(l.source) || adj.set(l.source, []).get(l.source)).push({ to: l.target, rel: l.relation });
    (adj.get(l.target) || adj.set(l.target, []).get(l.target)).push({ to: l.source, rel: l.relation });
  }
  const nodesByFile = new Map();
  for (const n of graph.nodes) {
    if (!n.source_file) continue;
    (nodesByFile.get(n.source_file) || nodesByFile.set(n.source_file, []).get(n.source_file)).push(n);
  }

  // ---- seed from cosine: the top lexically-relevant files (same signal as vector) ----
  const SEED_FILES = 8;
  const seedFileScore = new Map(); // file -> best cosine (scaled up for workable magnitudes)
  for (const c of scoredChunks(question, files)) {
    if (!seedFileScore.has(c.file)) seedFileScore.set(c.file, c.score * 10);
    if (seedFileScore.size >= SEED_FILES) break;
  }
  if (seedFileScore.size === 0) return { method: 'graph', chunks: [], tokens: 0, seeds: 0 };

  // activation: every node of a seed file starts at that file's cosine
  const score = new Map();
  for (const [file, s] of seedFileScore) {
    for (const n of nodesByFile.get(file) || []) score.set(n.id, s);
  }

  // ---- spread 1 hop over CODE structure to reach related-but-not-lexical neighbors ----
  const STRUCT = { contains: 0.6, calls: 0.7, imports_from: 0.5, method: 0.6, references: 0.6, uses: 0.55, indirect_call: 0.5, extends: 0.55 };
  const DECAY = 0.5;
  const frontier = [...score.entries()];
  for (const [id, s] of frontier) {
    const nbrs = (adj.get(id) || []).filter((e) => STRUCT[e.rel] != null);
    const deg = Math.max(1, nbrs.length);
    for (const { to, rel } of nbrs) {
      const add = (s * STRUCT[rel] * DECAY) / Math.sqrt(deg);
      if (add < 0.05) continue;
      score.set(to, Math.max(score.get(to) || 0, add)); // max, not sum: neighbors don't inflate
    }
  }

  // ---- per-file code score: max activation among its nodes (no node-count inflation) ----
  const fileScore = new Map(); // file -> { s, best:{node,score} }
  const bump = (n, val) => {
    const f = fileScore.get(n.source_file) || { s: 0, best: null };
    if (val > f.s) f.s = val;                       // file relevance = its strongest node
    if (!f.best || val > f.best.score) f.best = { node: n, score: val };
    fileScore.set(n.source_file, f);
  };
  for (const [id, s] of score) {
    const n = byId.get(id);
    if (!n || !n.source_file) continue;
    if (['note', 'document', 'rationale'].includes(n.file_type)) continue; // explainers handled below
    bump(n, s);
  }

  // ---- EXPLICIT explainer reach: grove's whole point ----
  // Follow curated note->code `mentions` / code->rationale edges from any activated code
  // node to the note that explains it, scored by its STRONGEST tie (so a hub note that
  // mentions many files lands just below its most-relevant code, not above it).
  const EXPLAIN_REL = { mentions: 1.0, rationale_for: 0.9, cites: 0.7, references: 0.5, conceptually_related_to: 0.5 };
  const EXPLAIN_BOOST = 0.9; // < 1: a note ranks just BELOW its code — supplement, not replacement
  const reach = new Map(); // explainer node -> max(act * relW)
  for (const l of graph.links) {
    const relW = EXPLAIN_REL[l.relation];
    if (relW == null) continue;
    const a = byId.get(l.source), b = byId.get(l.target);
    if (!a || !b) continue;
    const exp = ['note', 'document', 'rationale'].includes(a.file_type) ? a
      : ['note', 'document', 'rationale'].includes(b.file_type) ? b : null;
    const code = exp === a ? b : exp === b ? a : null;
    if (!exp || !code || !exp.source_file) continue;
    const act = score.get(code.id);
    if (!act) continue;
    reach.set(exp, Math.max(reach.get(exp) || 0, act * relW));
  }
  for (const [exp, r] of reach) bump(exp, r * EXPLAIN_BOOST);

  const rankedFiles = [...fileScore.entries()].sort((a, b) => b[1].s - a[1].s);

  // ---- emit one chunk per file under budget; cap explainer slots so code leads ----
  const EXPLAINER = new Set(['note', 'document', 'rationale']);
  const MAX_EXPLAINERS = 2;
  const out = [];
  let used = 0, exp = 0;
  for (const [, f] of rankedFiles) {
    const isExp = EXPLAINER.has(f.best.node.file_type);
    if (isExp && exp >= MAX_EXPLAINERS) continue; // notes supplement, don't flood
    const c = nodeChunk(f.best.node);
    if (!c) continue;
    if (used + c.tokens > budgetTokens && out.length) break;
    if (isExp) exp++;
    out.push({
      file: c.file, startLine: c.startLine, endLine: c.endLine, tokens: c.tokens,
      score: +f.s.toFixed(3), via: f.best.node.file_type, label: f.best.node.label,
    });
    used += c.tokens;
    if (used >= budgetTokens) break;
  }
  return { method: 'graph', chunks: out, tokens: used, seeds: seedFileScore.size };
}
