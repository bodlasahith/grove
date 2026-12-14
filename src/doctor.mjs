#!/usr/bin/env node
// Grove — `grove doctor [repoDir]`: "why isn't this working?" in one command.
//
// Checks the things that actually go wrong on first setup, and prints the exact fix for
// each: Node version, graphify on PATH, a built graph (and whether it's older than the
// code), .mcp.json registration, and the CLAUDE.md snippet. Read-only; never writes.
// Exit 0 if nothing needs fixing, 1 otherwise (warnings don't fail).
//
// Usage: grove doctor [repoDir]

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const repo = path.resolve(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? '.');
if (!fs.existsSync(repo)) { console.error(`grove doctor: no such directory: ${repo}`); process.exit(1); }

let failed = 0;
const out = (mark, msg, fix) => { console.log(`${mark} ${msg}`); if (fix) console.log(`    fix: ${fix}`); };
const ok = (m) => out('✓', m);
const warn = (m, f) => out('⚠', m, f);
const bad = (m, f) => { failed++; out('✗', m, f); };

console.log(`\nGrove doctor — ${repo}\n`);

// Node
const major = parseInt(process.versions.node, 10);
major >= 18 ? ok(`node ${process.versions.node}`) : bad(`node ${process.versions.node} is too old (need >= 18)`, 'install Node 18 or newer');

// graphify
const g = spawnSync('graphify', ['--help'], { stdio: 'ignore' });
g.error ? bad('graphify not found on PATH (grove build needs it)', 'uv tool install graphifyy   (or: pipx install graphifyy)') : ok('graphify installed');

// graph
const outDir = path.join(repo, 'graphify-out');
const graph = path.join(outDir, 'grove-graph.json');
if (!fs.existsSync(graph)) {
  bad('no graph built yet (graphify-out/grove-graph.json)', 'grove build');
} else {
  try {
    const j = JSON.parse(fs.readFileSync(graph, 'utf8'));
    const nodes = j.nodes?.length ?? 0;
    const notes = (j.nodes ?? []).filter((n) => n.file_type === 'note').length;
    ok(`graph built: ${nodes} nodes${notes ? `, ${notes} notes` : ''}`);
    if (!notes) warn('no notes linked: grove only adds value over code search once you have design notes', 'write a markdown note, or have your agent call grove_note');
    // newest tracked-looking source file vs graph age
    const gt = fs.statSync(graph).mtimeMs;
    const r = spawnSync('git', ['-C', repo, 'log', '-1', '--format=%ct'], { encoding: 'utf8' });
    const last = r.status === 0 ? parseInt(r.stdout, 10) * 1000 : 0;
    if (last && last > gt) warn('graph is older than the latest commit', 'grove build --update');
  } catch { bad('graphify-out/grove-graph.json is not valid JSON', 'grove build'); }
}

// MCP registration
const mcpFile = path.join(repo, '.mcp.json');
let mcpOk = false;
try { mcpOk = !!JSON.parse(fs.readFileSync(mcpFile, 'utf8')).mcpServers?.grove; } catch { /* absent or invalid */ }
mcpOk ? ok('MCP server registered in .mcp.json') : warn('agent is not wired up (.mcp.json has no grove server)', 'grove init');

// CLAUDE.md snippet
let snippet = false;
try { snippet = fs.readFileSync(path.join(repo, 'CLAUDE.md'), 'utf8').includes('<!-- grove:start -->'); } catch { /* absent */ }
snippet ? ok('CLAUDE.md tells the agent to use grove') : warn('CLAUDE.md has no grove block, so the agent may not call it', 'grove init');

console.log(failed ? `\n${failed} problem${failed === 1 ? '' : 's'} to fix.` : '\nAll good.');
process.exit(failed ? 1 : 0);
