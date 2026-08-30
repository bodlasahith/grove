# Why grove seeds traversal from TF-IDF cosine

**Why:** We seed graphRetrieve from the same cosine signal a vector search would use, so the ONLY variable between grove and the vector baseline is graph traversal. This keeps the benchmark a fair, controlled comparison — any recall/why-note difference is attributable to edges, not a better seed.

Relates to: `graphRetrieve`, `scoredChunks`, `vectorRetrieve`, `src/retrieve.mjs`

<!-- grove: captured 2026-08-30 · provenance: write-back -->
