// Dense-embedding baseline + dense-seeded grove.
//
// A "strong semantic baseline" for the paper's threat-to-validity: does grove's why-note
// edge still win when the baseline can match by MEANING, not just shared words? Embeds the
// SAME chunks the TF-IDF baseline uses (corpusChunks), ranks by cosine over bge-small
// embeddings. denseRetrieve = the baseline; denseGrove = grove seeded from those same dense
// scores (traversal is the only difference).

import { corpusChunks, graphRetrieve } from '../../src/retrieve.mjs';
import { embed, cos } from './embed.mjs';

// embed all corpus chunks once per ctx (cached in-memory; all questions in a run reuse it)
async function chunkEmbeddings(ctx) {
  if (ctx._denseEmb) return ctx._denseEmb;
  const chunks = corpusChunks(ctx);
  const vecs = [];
  const BATCH = 64;
  for (let i = 0; i < chunks.length; i += BATCH) {
    const part = await embed(chunks.slice(i, i + BATCH).map((c) => c.text));
    for (const v of part) vecs.push(v);
  }
  ctx._denseEmb = { chunks, vecs };
  return ctx._denseEmb;
}

// all chunks scored by semantic cosine to the query, sorted desc (same shape as scoredChunks)
export async function denseScored(ctx, question) {
  const { chunks, vecs } = await chunkEmbeddings(ctx);
  const [q] = await embed([question], { isQuery: true });
  return chunks
    .map((c, i) => ({ file: c.file, startLine: c.startLine, endLine: c.endLine, tokens: c.tokens, score: cos(q, vecs[i]) }))
    .sort((a, b) => b.score - a.score);
}

// dense baseline: top semantic chunks under budget (dedup by file:start)
export async function denseRetrieve(ctx, question, budget = 1800) {
  const ranked = await denseScored(ctx, question);
  const out = []; let used = 0; const seen = new Set();
  for (const c of ranked) {
    const k = c.file + ':' + c.startLine;
    if (seen.has(k)) continue;
    if (used + c.tokens > budget && out.length) break;
    seen.add(k);
    out.push({ file: c.file, startLine: c.startLine, endLine: c.endLine, tokens: c.tokens, score: +c.score.toFixed(4), via: 'code' });
    used += c.tokens;
    if (used >= budget) break;
  }
  return { method: 'dense', chunks: out, tokens: used };
}

// grove seeded from dense embeddings, then graph traversal
export async function denseGrove(ctx, question, budget = 1800) {
  const seedRanking = await denseScored(ctx, question);
  return graphRetrieve(ctx, question, budget, { seedRanking });
}
