// Grove experiment — VECTOR baseline retriever.
//
// Classic vector-space retrieval: chunk the whole corpus, build TF-IDF vectors,
// L2-normalize, and rank chunks by cosine similarity to the query vector. This is
// the standard "no embedding API needed" stand-in for semantic vector search — and
// with camelCase-splitting in the tokenizer it's a STRONG lexical baseline, not a
// strawman. (A dense-embedding model would help on pure synonymy but not on the
// structural/relational questions where the graph is designed to win.)
//
// export: vectorRetrieve(question, corpusFileList, budgetTokens) -> ordered chunks

import { chunkFile, tokenize, estTokens } from './corpus.mjs';

function buildIndex(files) {
  const chunks = [];
  for (const f of files) for (const c of chunkFile(f)) chunks.push(c);
  const df = new Map();
  for (const c of chunks) {
    c.tf = new Map();
    for (const t of tokenize(c.text)) c.tf.set(t, (c.tf.get(t) || 0) + 1);
    for (const t of c.tf.keys()) df.set(t, (df.get(t) || 0) + 1);
  }
  const N = chunks.length;
  const idf = new Map();
  for (const [t, d] of df) idf.set(t, Math.log((N + 1) / (d + 0.5)));
  // build normalized weight vectors
  for (const c of chunks) {
    let norm = 0;
    c.vec = new Map();
    for (const [t, f] of c.tf) {
      const w = (1 + Math.log(f)) * (idf.get(t) || 0);
      c.vec.set(t, w);
      norm += w * w;
    }
    c.norm = Math.sqrt(norm) || 1;
  }
  return { chunks, idf };
}

function queryVec(question, idf) {
  const tf = new Map();
  for (const t of tokenize(question)) tf.set(t, (tf.get(t) || 0) + 1);
  const vec = new Map();
  let norm = 0;
  for (const [t, f] of tf) {
    const w = (1 + Math.log(f)) * (idf.get(t) || 0);
    if (w > 0) { vec.set(t, w); norm += w * w; }
  }
  return { vec, norm: Math.sqrt(norm) || 1 };
}

function cosine(q, c) {
  let dot = 0;
  const [small, big] = q.vec.size < c.vec.size ? [q.vec, c.vec] : [c.vec, q.vec];
  for (const [t, w] of small) { const o = big.get(t); if (o) dot += w * o; }
  return dot / (q.norm * c.norm);
}

let _index = null, _indexKey = null;
function indexFor(files) {
  const key = files.length + ':' + files[0];
  if (!_index || _indexKey !== key) { _index = buildIndex(files); _indexKey = key; }
  return _index;
}

// all chunks scored by cosine, sorted desc (no budget cut). Shared so the graph
// retriever can seed from the SAME signal the vector baseline ranks on — isolating
// the traversal as the only difference between the two methods.
export function scoredChunks(question, files) {
  const idx = indexFor(files);
  const q = queryVec(question, idx.idf);
  return idx.chunks
    .map((c) => ({ file: c.file, startLine: c.startLine, endLine: c.endLine, tokens: c.tokens, score: cosine(q, c) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
}

export function vectorRetrieve(question, files, budgetTokens = 1800) {
  const ranked = scoredChunks(question, files).map((x) => ({ c: x, score: x.score }));

  const out = [];
  let used = 0;
  const seen = new Set();
  for (const { c, score } of ranked) {
    const k = c.file + ':' + c.startLine;
    if (seen.has(k)) continue;
    if (used + c.tokens > budgetTokens && out.length) break;
    seen.add(k);
    out.push({ file: c.file, startLine: c.startLine, endLine: c.endLine, tokens: c.tokens, score: +score.toFixed(4) });
    used += c.tokens;
    if (used >= budgetTokens) break;
  }
  return { method: 'vector', chunks: out, tokens: used };
}
