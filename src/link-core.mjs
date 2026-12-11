// Grove — shared note<->code resolution core.
//
// The deterministic heart of the linker: turn a code graph's nodes into a lookup index,
// pull candidate mentions out of a note's markdown, and resolve each mention to real
// code-node ids. It ONLY yields an edge when a mention resolves to a real node — so the
// output never dangles (the failure mode of graphify's LLM pass, 232 dangling edges).
//
// Both the batch linker (link.mjs, whole-repo rebuild) and the incremental write-back
// (note.mjs, one note appended live) import this, so an agent-written note is linked by
// EXACTLY the same rules as a full rebuild — incremental and full stay consistent.

import path from 'node:path';

export const CODE_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.py', '.go', '.rs', '.java', '.sql', '.json']);
// bare-symbol tokens too generic to trust as a code link on their own
export const STOP = new Set(['props', 'styles', 'state', 'type', 'types', 'data', 'name', 'id', 'value', 'index', 'config', 'error', 'result', 'key', 'item', 'list', 'node', 'edge', 'app', 'main', 'test', 'colors', 'color', 'theme']);

// Which files count as notes: markdown, reStructuredText, plain text. A .txt is skipped
// when it is clearly tooling, not prose (requirements.txt, CMakeLists.txt, robots.txt, ...).
const NOISE_TXT = /^(requirements.*|constraints.*|cmakelists|robots|license.*|licence.*|copying|manifest|sources|dependency_links|top_level|entry_points|pip-.*)\.txt$/i;
export function isNoteFile(name) {
  const n = name.toLowerCase();
  if (n.endsWith('.md') || n.endsWith('.rst')) return true;
  return n.endsWith('.txt') && !NOISE_TXT.test(n);
}

export const norm = (s) => s.toLowerCase().replace(/\(\)$/, '').replace(/[^a-z0-9_]/g, '');

// a prose token is only trusted as a code mention if it's distinctive: has an internal
// capital (camelCase/PascalCase) or is long-ish — never a plain short lowercase word.
export const distinctive = (t) => /[a-z][A-Z]/.test(t) || /^[A-Z][a-z]+[A-Z]/.test(t) || t.length >= 7;

// ---------- build a resolution index from code nodes ----------
// Accepts graphify code nodes OR grove-graph.json code nodes — same shape either way
// (id, label, source_file, source_location, file_type). Node is "code" if file_type is
// 'code' (grove-graph) or undefined (raw graphify grove.json edges already filtered).
export function buildCodeIndex(nodes) {
  const bySymbol = new Map();   // normalized symbol -> [node]
  const byFileSuffix = [];      // { file, node } for endsWith matching (file-level nodes)
  for (const n of nodes) {
    const sym = norm(n.label || '');
    if (sym) {
      if (!bySymbol.has(sym)) bySymbol.set(sym, []);
      bySymbol.get(sym).push(n);
    }
    if (n.source_file && (n.source_location === 'L1' || /\.[a-z]+$/i.test(n.label || ''))) {
      byFileSuffix.push({ file: n.source_file.replace(/\\/g, '/'), node: n });
    }
  }
  return { bySymbol, byFileSuffix };
}

// ---------- mention extraction ----------
const RE_BACKTICK = /`([^`\n]{2,60})`/g;
const RE_WIKILINK = /\[\[([^\]]{1,80})\]\]/g;
const RE_PATH = /\b((?:[\w.-]+\/){1,}[\w.-]+\.[a-z]{1,5})(?::L?(\d+))?/gi;
const RE_FILENAME = /\b([\w.-]+\.(?:ts|tsx|js|jsx|mjs|py|go|rs|sql|json))\b/gi;   // bare filename, no path
const RE_PROSE = /\b([A-Za-z_][A-Za-z0-9_]{3,})\b/g;                              // any word-ish token

// Pull candidate mention strings out of note text, plus any [[wikilinks]]. `index` is
// needed so a plain prose token is only kept when it actually names a known symbol.
export function extractMentions(text, index) {
  const candidates = [];
  const wikilinks = [];
  let m;
  RE_BACKTICK.lastIndex = 0;
  while ((m = RE_BACKTICK.exec(text))) candidates.push(m[1]);
  RE_PATH.lastIndex = 0;
  while ((m = RE_PATH.exec(text))) candidates.push(m[1]);
  RE_FILENAME.lastIndex = 0;
  while ((m = RE_FILENAME.exec(text))) candidates.push(m[1]);
  RE_PROSE.lastIndex = 0;
  while ((m = RE_PROSE.exec(text))) { if (distinctive(m[1]) && index.bySymbol.has(norm(m[1]))) candidates.push(m[1]); }
  RE_WIKILINK.lastIndex = 0;
  while ((m = RE_WIKILINK.exec(text))) wikilinks.push(m[1].trim());
  return { candidates, wikilinks };
}

// resolve one raw mention string -> array of {node, rel, confidence, kind}
export function resolveMention(raw, index) {
  const t = raw.trim();
  // file / path mention
  if (t.includes('/') || CODE_EXT.has(path.extname(t).toLowerCase())) {
    const clean = t.replace(/^\.\//, '').split(/[)\s,]/)[0];
    const hits = index.byFileSuffix.filter(({ file }) => file === clean || file.endsWith('/' + clean) || file.endsWith(clean));
    hits.sort((a, b) => b.file.length - a.file.length); // most specific path first
    return hits.slice(0, 2).map(({ node }) => ({ node, rel: 'mentions', confidence: 1.0, kind: 'file' }));
  }
  // symbol mention
  const key = norm(t);
  if (!key || key.length < 3 || STOP.has(key)) return [];
  if (!/^[a-z_][a-z0-9_]*$/.test(key)) return []; // must look like an identifier
  const hits = index.bySymbol.get(key);
  if (!hits) return [];
  const conf = hits.length === 1 ? 0.95 : 0.8;
  return hits.slice(0, 3).map((node) => ({ node, rel: 'mentions', confidence: conf, kind: 'symbol' }));
}

// Resolve every mention in a note's text to a deduped set of edges against `index`.
// Returns { edges: [{node, rel, confidence, kind, via}], wikilinks, candidateCount, resolved }.
export function resolveNote(text, index) {
  const { candidates, wikilinks } = extractMentions(text, index);
  const edges = [];
  const seen = new Set();
  for (const c of candidates) {
    for (const r of resolveMention(c, index)) {
      if (seen.has(r.node.id)) continue;
      seen.add(r.node.id);
      edges.push({ ...r, via: c });
    }
  }
  return { edges, wikilinks, candidateCount: candidates.length, resolved: edges.length };
}
