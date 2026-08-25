// Local dense embeddings via transformers.js (ONNX, no API key). Mean-pooled + L2-normalized,
// so a dot product IS cosine similarity. Model cached under experiments/embed/.models.
import { pipeline, env } from '@huggingface/transformers';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
env.cacheDir = path.join(HERE, '.models');
env.allowRemoteModels = true;

const MODEL = 'Xenova/bge-small-en-v1.5'; // 384-dim, strong small retrieval model
let _pipe = null;
export async function embedder() {
  if (!_pipe) _pipe = await pipeline('feature-extraction', MODEL);
  return _pipe;
}
// bge models expect a short instruction on the QUERY side (not the documents)
const QUERY_PREFIX = 'Represent this sentence for searching relevant passages: ';
export async function embed(texts, { isQuery = false } = {}) {
  const pipe = await embedder();
  const input = texts.map((t) => (isQuery ? QUERY_PREFIX + t : t));
  const out = await pipe(input, { pooling: 'mean', normalize: true });
  return out.tolist(); // array of 384-float vectors
}
export function cos(a, b) { let d = 0; for (let i = 0; i < a.length; i++) d += a[i] * b[i]; return d; }
