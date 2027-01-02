#!/usr/bin/env node
// Grove — memory write-back. The inverse of retrieval: capture a decision/rationale as a
// real markdown note, link it to the code it's about using the SAME deterministic resolver
// as the batch linker, and splice it into grove-graph.json live — so it is retrievable in
// the very next `grove context` / grove_context call, and picked up unchanged on any future
// full rebuild (it's just a .md file). This closes grove's loop: an agent doesn't only READ
// the "why", it WRITES the why it just reasoned out, for its future self and the human.
//
// CLI:
//   grove note "<title>" --why "<rationale>" --files a.ts,b.ts --symbols fn1,fn2 [--body "..."]
//   grove note "<title>" --refs "a.ts,fnName"        (refs = files or symbols, auto-detected)
// Options: --graph <grove-graph.json> --repo <root> --dir <notes dir, default .grove/notes>
//
// Programmatic: import { appendNote } from './note.mjs'

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCodeIndex, resolveNote } from './link-core.mjs';
import { resolveGraphPath, readGraph } from './retrieve.mjs';

const slugify = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'note';

function dominantCommunity(nodes) {
  const c = new Map();
  for (const n of nodes) if (n && n.community != null) c.set(n.community, (c.get(n.community) || 0) + 1);
  let best = null, hi = -1;
  for (const [k, v] of c) if (v > hi) { best = k; hi = v; }
  return best;
}

// Render a captured decision into a human-readable markdown note whose code references
// are backtick-wrapped so the deterministic linker resolves them to `mentions` edges.
export function renderNote({ title, body, why, refs = [], stamp }) {
  const lines = [`# ${title}`, ''];
  if (body && body.trim()) { lines.push(body.trim(), ''); }
  if (why && why.trim()) { lines.push(`**Why:** ${why.trim()}`, ''); }
  if (refs.length) { lines.push('Relates to: ' + refs.map((r) => '`' + r + '`').join(', '), ''); }
  if (stamp) lines.push(`<!-- grove: captured ${stamp} · provenance: write-back -->`, '');
  return lines.join('\n');
}

// Append (or replace) a note in grove-graph.json. Returns a report object.
export function appendNote({ graphPath, repoRoot, title, body = '', why = '', refs = [], dir = '.grove/notes', stamp } = {}) {
  if (!title || !title.trim()) throw new Error('note title is required');
  graphPath = resolveGraphPath(graphPath);
  repoRoot = repoRoot ? path.resolve(repoRoot) : path.resolve(path.dirname(graphPath), '..');

  const graph = readGraph(graphPath);
  const codeNodes = graph.nodes.filter((n) => n.file_type === 'code');
  const index = buildCodeIndex(codeNodes);
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));

  // 1. compose + write the markdown note (a real file — the substrate grove links)
  const md = renderNote({ title, body, why, refs, stamp });
  const noteDirAbs = path.resolve(repoRoot, dir);
  fs.mkdirSync(noteDirAbs, { recursive: true });
  const fileAbs = path.join(noteDirAbs, slugify(title) + '.md');
  fs.writeFileSync(fileAbs, md);
  const rel = path.relative(repoRoot, fileAbs).replace(/\\/g, '/');
  const noteNodeId = 'note::' + rel;

  // 2. resolve the note's mentions to code, deterministically (same core as full rebuild)
  const { edges, resolved } = resolveNote(md, index);

  // 3. drop any prior version of this note (idempotent re-capture / update)
  graph.nodes = graph.nodes.filter((n) => n.id !== noteNodeId);
  graph.links = graph.links.filter((l) => l.source !== noteNodeId && l.target !== noteNodeId);

  if (resolved === 0) {
    // No resolvable code reference -> a full rebuild wouldn't graph-link it either, so we
    // don't splice an unreachable node. The file is still written for the human.
    fs.writeFileSync(graphPath, JSON.stringify(graph));
    return { file: rel, noteNodeId, edges: 0, linked: false, graphPath };
  }

  // 4. splice note node + mention edges (same shape merge.mjs emits — retrieval treats it identically)
  graph.nodes.push({
    id: noteNodeId,
    label: title,
    norm_label: title.toLowerCase(),
    file_type: 'note',
    source_file: rel,
    source_location: null,
    community: dominantCommunity(edges.map((e) => byId.get(e.node.id))),
    _origin: 'grove',
  });
  for (const e of edges) {
    graph.links.push({
      source: noteNodeId,
      target: e.node.id,
      relation: 'mentions',
      confidence: e.confidence >= 0.95 ? 'EXTRACTED' : 'INFERRED',
      confidence_score: e.confidence,
      source_file: rel,
      source_location: null,
      weight: e.confidence,
      _origin: 'grove',
    });
  }
  if (graph.graph && typeof graph.graph === 'object') graph.graph.grove_merged = true;
  fs.writeFileSync(graphPath, JSON.stringify(graph));

  return {
    file: rel, noteNodeId, linked: true, graphPath,
    edges: edges.length,
    targets: edges.map((e) => ({ label: e.node.label, file: e.node.source_file, via: e.via, confidence: e.confidence })),
  };
}

// ---------- CLI ----------
const USAGE = 'usage: grove note "<title>" --why "<rationale>" --files a.ts,b.ts --symbols fn1,fn2 [--body "..."] [--refs a,b] [--graph <g>] [--repo <dir>] [--dir <notes dir>] [--json]';
const VALUE_OPTS = new Set(['--why', '--body', '--files', '--symbols', '--refs', '--graph', '--repo', '--dir']);

// Mistakes must fail loudly: a misspelled option (`--whi "..."`) used to be folded into the
// note's title, silently writing a note with no rationale.
function parseArgs(argv) {
  const out = { refs: [] };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--') && a !== '--json' && !VALUE_OPTS.has(a)) { out.error = `unknown option '${a}'`; break; }
    if (VALUE_OPTS.has(a) && (i + 1 >= argv.length || argv[i + 1].startsWith('--'))) { out.error = `option '${a}' needs a value`; break; }
    if (a === '--why') out.why = argv[++i];
    else if (a === '--body') out.body = argv[++i];
    else if (a === '--files' || a === '--symbols' || a === '--refs') out.refs.push(...(argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean));
    else if (a === '--graph') out.graphPath = argv[++i];
    else if (a === '--repo') out.repoRoot = argv[++i];
    else if (a === '--dir') out.dir = argv[++i];
    else if (a === '--json') out.json = true;
    else positional.push(a);
  }
  out.title = positional.join(' ').trim();
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.error) { console.error(`grove note: ${opts.error}\n${USAGE}`); process.exit(1); }
  if (!opts.title) { console.error(USAGE); process.exit(1); }
  // A note with no rationale and no body is just a title: it would be written, but give a future agent nothing.
  if (!(opts.why || '').trim() && !(opts.body || '').trim()) {
    console.error(`grove note: nothing to record — add --why "<rationale>" (or --body "...")\n${USAGE}`); process.exit(1);
  }
  let stamp; try { stamp = new Date().toISOString().slice(0, 10); } catch { stamp = null; }
  let r;
  try { r = appendNote({ ...opts, stamp }); }
  catch (e) { console.error('grove note: ' + e.message); process.exit(1); }
  if (opts.json) { console.log(JSON.stringify(r, null, 2)); process.exit(0); }

  console.log(`\nGrove — captured note: ${r.file}`);
  if (!r.linked) {
    console.log('  ⚠ no resolvable code reference found — the note was written but is NOT graph-linked yet.');
    console.log('    Add a --files path or a --symbols name that exists in the code graph so future');
    console.log('    questions can reach it. (grove only emits an edge when a mention resolves to real code.)');
  } else {
    console.log(`  linked to ${r.edges} code node${r.edges === 1 ? '' : 's'} (dangling: 0, by construction):`);
    for (const t of r.targets.slice(0, 8)) console.log(`    --mentions--> ${t.label}  [${t.file}]  (via \`${t.via}\`)`);
    console.log(`\n  It's retrievable now: grove context "<a question this decision answers>"`);
  }
}
