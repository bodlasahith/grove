#!/usr/bin/env node
// Grove — MCP server (stdio). Exposes grove's graph-traversal retrieval as a tool an
// agent can call live: give it a question, get back the answer code PLUS the design
// notes/rationale that explain it. Zero dependencies — a minimal newline-delimited
// JSON-RPC 2.0 loop over stdin/stdout, which is the MCP stdio transport.
//
// Register (Claude Code):  claude mcp add grove -- node /Users/bsahith/Documents/grove/src/mcp.mjs
// Point it at a graph with the GROVE_GRAPH env var (or the tool's `graph` argument).

import { loadContext, resolveGraphPath, graphRetrieve, vectorRetrieve, assemble } from './retrieve.mjs';

const PROTOCOL = '2024-11-05';

// cache loaded repo contexts by graph path — the graph is large, parse once
const _ctx = new Map();
function ctxFor(graph, repoRoot) {
  const graphPath = resolveGraphPath(graph); // explicit arg, else cwd graph, else $GROVE_GRAPH
  const key = graphPath + '::' + (repoRoot || '');
  if (!_ctx.has(key)) _ctx.set(key, loadContext({ graphPath, repoRoot }));
  return _ctx.get(key);
}

const TOOL = {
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

function callTool(args) {
  const question = (args.question || '').trim();
  if (!question) throw new Error('question is required');
  const ctx = ctxFor(args.graph, args.repo);
  const budget = Number(args.budget) || 1800;
  const result = args.method === 'vector'
    ? vectorRetrieve(ctx, question, budget)
    : graphRetrieve(ctx, question, budget);
  return assemble(result, { question });
}

// ---------- JSON-RPC dispatch ----------
function handle(msg) {
  const { id, method, params } = msg;
  const reply = (result) => ({ jsonrpc: '2.0', id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

  switch (method) {
    case 'initialize':
      return reply({ protocolVersion: PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: 'grove', version: '0.1.0' } });
    case 'tools/list':
      return reply({ tools: [TOOL] });
    case 'tools/call': {
      if (params?.name !== TOOL.name) return fail(-32602, `unknown tool: ${params?.name}`);
      try {
        return reply({ content: [{ type: 'text', text: callTool(params.arguments || {}) }] });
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
    try { msg = JSON.parse(line); } catch { continue; }
    const res = handle(msg);
    if (res) process.stdout.write(JSON.stringify(res) + '\n');
  }
});
process.stdin.on('end', () => process.exit(0));
