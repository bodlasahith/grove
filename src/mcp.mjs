#!/usr/bin/env node
// Grove — MCP server (stdio). Exposes grove's graph-traversal retrieval as a tool an
// agent can call live: give it a question, get back the answer code PLUS the design
// notes/rationale that explain it. Zero dependencies — a minimal newline-delimited
// JSON-RPC 2.0 loop over stdin/stdout, which is the MCP stdio transport.
//
// Register (Claude Code), from the repo:  claude mcp add grove -- grove mcp
// Point it at a graph with the GROVE_GRAPH env var (or the tool's `graph` argument).

import { loadContext, resolveGraphPath, graphRetrieve, vectorRetrieve, assemble } from './retrieve.mjs';
import { appendNote } from './note.mjs';
import { freshnessFor, staleTag, auditGraph } from './freshness.mjs';
import fs from 'node:fs';
import path from 'node:path';

const PROTOCOL = '2024-11-05';
// Report the real package version (it used to be a hardcoded '0.1.0' that disagreed with `grove --version`).
const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

// cache loaded repo contexts by graph path — the graph is large, parse once
const _ctx = new Map();
function ctxFor(graph, repoRoot) {
  const graphPath = resolveGraphPath(graph); // explicit arg, else cwd graph, else $GROVE_GRAPH
  const key = graphPath + '::' + (repoRoot || '');
  if (!_ctx.has(key)) _ctx.set(key, loadContext({ graphPath, repoRoot }));
  return _ctx.get(key);
}
// a write-back mutates the graph on disk — drop any cached context for it so the next
// grove_context read reflects the note we just captured.
function invalidate(graph, repoRoot) {
  const graphPath = resolveGraphPath(graph);
  for (const k of [..._ctx.keys()]) if (k.startsWith(graphPath + '::')) _ctx.delete(k);
}

const CONTEXT_TOOL = {
  name: 'grove_context',
  description: 'Fetch context for a question about the codebase by traversing grove\'s fused '
    + 'code+notes graph. Returns the answer code PLUS the design notes / rationale that explain '
    + 'WHY it is that way (which plain vector/keyword search misses) plus structurally-linked '
    + 'neighbors. Use this before answering questions about how or why the code works.',
  inputSchema: {
    type: 'object',
    properties: {
      question: { type: 'string', description: 'A natural-language question about the codebase.' },
      budget: { type: 'number', description: 'Approx token budget for the returned context (default 1800).' },
      graph: { type: 'string', description: 'Path to a grove-graph.json (default: ./graphify-out/grove-graph.json, else $GROVE_GRAPH).' },
      repo: { type: 'string', description: 'Repo root (default: inferred as parent of graphify-out/).' },
      method: { type: 'string', enum: ['graph', 'vector'], description: 'Retrieval method (default graph).' },
    },
    required: ['question'],
  },
};

const NOTE_TOOL = {
  name: 'grove_note',
  description: 'Write back a design decision or rationale as a durable, graph-linked note. '
    + 'Call this the moment you make or learn a NON-OBVIOUS choice — why an approach was taken, '
    + 'why an alternative was rejected, a gotcha, a constraint — so grove_context can surface it '
    + 'to your future self and the human. The note is linked to the exact code it is about via '
    + '`files`/`symbols`, becomes retrievable immediately, and is a real markdown file in the repo. '
    + 'Capture the WHY that is not evident from reading the code itself; do not log the obvious.',
  inputSchema: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'Short decision title, e.g. "Why retries use jittered backoff".' },
      why: { type: 'string', description: 'The rationale — why this, why not the alternative, what breaks otherwise.' },
      body: { type: 'string', description: 'Optional extra prose/context beyond the one-line why.' },
      files: { type: 'array', items: { type: 'string' }, description: 'Repo-relative code files this decision is about (e.g. ["src/retry.ts"]). Used to link the note to code.' },
      symbols: { type: 'array', items: { type: 'string' }, description: 'Function/class/symbol names this decision is about (e.g. ["backoff","withRetry"]).' },
      graph: { type: 'string', description: 'Path to grove-graph.json (default: ./graphify-out/grove-graph.json, else $GROVE_GRAPH).' },
      repo: { type: 'string', description: 'Repo root (default: inferred as parent of graphify-out/).' },
    },
    required: ['title', 'why'],
  },
};

const STALE_TOOL = {
  name: 'grove_stale',
  description: 'Audit which design notes have drifted out of sync with the code they explain '
    + '(code changed since the note was written, or the linked code no longer exists). Call this '
    + 'before trusting or building on an older "why" note, or after a refactor, to know which '
    + 'notes to re-capture with grove_note. Same check as `grove stale`.',
  inputSchema: {
    type: 'object',
    properties: {
      graph: { type: 'string', description: 'Path to grove-graph.json (default: ./graphify-out/grove-graph.json, else $GROVE_GRAPH).' },
      repo: { type: 'string', description: 'Repo root (default: inferred as parent of graphify-out/).' },
    },
  },
};

const TOOLS = [CONTEXT_TOOL, NOTE_TOOL, STALE_TOOL];

// Agents sometimes send a single string where the schema says array (files: "src/a.ts"), or a
// number/null where it says string. Spreading a string made one "file" per character and
// wrote an unlinked note; .trim() on a number threw an opaque TypeError. Normalize instead.
const asText = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));
function asList(v) {
  if (v == null) return [];
  const items = Array.isArray(v) ? v : String(v).split(',');
  return items.map((s) => String(s).trim()).filter(Boolean);
}

function callContext(args) {
  const question = asText(args.question).trim();
  if (!question) throw new Error('question is required');
  const ctx = ctxFor(args.graph, args.repo);
  const budget = Number(args.budget) || 1800;
  const result = args.method === 'vector'
    ? vectorRetrieve(ctx, question, budget)
    : graphRetrieve(ctx, question, budget);
  // flag surfaced notes whose linked code has drifted, so the agent doesn't trust a stale "why"
  let freshTags = null;
  try {
    const fresh = freshnessFor({ graph: ctx.graph, repoRoot: ctx.repoRoot, noteFiles: result.chunks.map((c) => c.file) });
    if (fresh.size) freshTags = new Map([...fresh].map(([f, v]) => [f, staleTag(v)]));
  } catch { /* no git / not resolvable — skip silently */ }
  return assemble(result, { question, freshTags });
}

function callNote(args) {
  const title = asText(args.title).trim();
  if (!title) throw new Error('title is required');
  const refs = [...asList(args.files), ...asList(args.symbols)];
  let stamp; try { stamp = new Date().toISOString().slice(0, 10); } catch { stamp = null; }
  const r = appendNote({ graphPath: args.graph, repoRoot: args.repo, title, why: asText(args.why), body: asText(args.body), refs, stamp });
  invalidate(args.graph, args.repo); // next grove_context read sees the new note
  if (!r.linked) {
    return `Note written to ${r.file}, but NO code reference resolved, so it is not graph-linked yet. `
      + `Re-capture with a \`files\` path or \`symbols\` name that exists in the code graph.`;
  }
  const lines = [`Captured "${title}" -> ${r.file}`, `Linked to ${r.edges} code node(s) (0 dangling):`];
  for (const t of r.targets.slice(0, 8)) lines.push(`  · ${t.label}  [${t.file}]  (via \`${t.via}\`)`);
  lines.push('It is retrievable now via grove_context.');
  return lines.join('\n');
}

function callStale(args) {
  const graphPath = resolveGraphPath(args.graph);
  const repoRoot = args.repo ? path.resolve(args.repo) : path.resolve(path.dirname(graphPath), '..');
  // read fresh from disk: notes may have been written since any cached context was loaded
  const graph = JSON.parse(fs.readFileSync(graphPath, 'utf8'));
  const { results } = auditGraph({ graph, repoRoot });
  const by = (s) => results.filter((r) => r.status === s);
  const missing = by('missing'), stale = by('stale'), fresh = by('fresh'), unknown = by('unknown');
  const lines = [`${results.length} linked notes: ${fresh.length} fresh, ${stale.length} stale, ${missing.length} missing code, ${unknown.length} unknown.`];
  for (const r of missing) lines.push(`MISSING  ${r.note} — gone: ${r.missing.join(', ')}`);
  for (const r of stale) lines.push(`STALE    ${r.note} — ${r.changed.map((c) => `${c.file} (${c.why})`).join('; ')}`);
  if (stale.length || missing.length) lines.push('Re-capture a drifted note with grove_note (same title, current rationale) to refresh it.');
  return lines.join('\n');
}

const HANDLERS = { grove_context: callContext, grove_note: callNote, grove_stale: callStale };

// ---------- JSON-RPC dispatch ----------
function handle(msg) {
  // a valid request is a JSON object; anything else (null, a number, an array) is -32600, never a crash
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
    return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'invalid request: expected a JSON-RPC object' } };
  }
  const { id, method, params } = msg;
  const reply = (result) => ({ jsonrpc: '2.0', id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

  switch (method) {
    case 'initialize':
      return reply({ protocolVersion: PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: 'grove', version: VERSION } });
    case 'tools/list':
      return reply({ tools: TOOLS });
    case 'tools/call': {
      const handler = HANDLERS[params?.name];
      if (!handler) return fail(-32602, `unknown tool: ${params?.name}`);
      try {
        const a = params.arguments;
        return reply({ content: [{ type: 'text', text: handler(a && typeof a === 'object' && !Array.isArray(a) ? a : {}) }] });
      } catch (e) {
        return reply({ content: [{ type: 'text', text: `grove error: ${e.message}` }], isError: true });
      }
    }
    case 'ping':
      return reply({});
    default:
      // notifications (no id) get no response; unknown requests error
      return id === undefined ? null : fail(-32601, `method not found: ${method}`);
  }
}

// ---------- stdio loop (newline-delimited JSON) ----------
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch {
      // JSON-RPC: unparseable input gets a parse error (id null) instead of being dropped silently
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error: line is not valid JSON' } }) + '\n');
      continue;
    }
    let res;
    try { res = handle(msg); } catch (e) {
      res = { jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32603, message: `internal error: ${e.message}` } };
    }
    if (res) process.stdout.write(JSON.stringify(res) + '\n');
  }
});
process.stdin.on('end', () => process.exit(0));
