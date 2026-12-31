#!/usr/bin/env node
// Grove — `grove <command>`: one entry point for every tool.
//
// Each subcommand runs the existing script unchanged (same args, same output), so the
// per-tool bins (grove-context, grove-note, …) and `grove <cmd>` can't drift apart.
// `grove build` is the only new behavior: graphify → link → merge in one step, which
// is what a first-time user actually wants.
//
// Usage:
//   grove init [repoDir]             register the MCP server + CLAUDE.md snippet for agents
//   grove build [repoDir] [--update] build graphify-out/grove-graph.json (--update = incremental)
//   grove context "<question>" ...   agent-ready context (code + the notes explaining it)
//   grove note "<title>" --why ...   capture a decision as a graph-linked note
//   grove stale [--strict]           flag notes whose linked code changed
//   grove stats [--json]             graph summary + live 0-dangling-edges check
//   grove mcp                        stdio MCP server (grove_context, grove_note, grove_stale)
//   grove doctor [repoDir]           diagnose setup problems and print the fix
//   grove help <command>             same as grove <command> --help
//   grove link | merge | explain | query   lower-level pipeline + query tools

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.dirname(fileURLToPath(import.meta.url));
const COMMANDS = {
  init: 'init.mjs', doctor: 'doctor.mjs', context: 'context.mjs', note: 'note.mjs', stale: 'stale.mjs', stats: 'stats.mjs', mcp: 'mcp.mjs',
  link: 'link.mjs', merge: 'merge.mjs', explain: 'explain.mjs', query: 'grove-query.mjs',
};

const HELP = `grove — shared graph memory between you and your coding agent

  grove init [repoDir]             set up agent access: .mcp.json + a CLAUDE.md snippet
  grove build [repoDir] [--update] build the graph for a repo (default: current dir);
                                   --update re-extracts only changed code (add --force after deleting code)
  grove context "<question>"       code + the design notes that explain it
  grove note "<title>" --why "..." --files a.ts --symbols fn
                                   record a decision as a graph-linked note
  grove stale [--strict] [--brief] flag notes whose linked code changed since
                                   (--brief: one line per note)
  grove stats [--json]             graph summary; re-checks 0 dangling edges
  grove mcp                        MCP server for Claude Code / other agents
  grove doctor [repoDir]           check your setup and print the fix for anything wrong
  grove version                    print the installed version (also --version, -v)

  grove <command> --help           usage for one command

  lower level: grove link | merge | explain | query

Requires graphify for 'build':  uv tool install graphifyy   (or: pipx install graphifyy)
Docs: https://github.com/bodlasahith/grove`;

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
  if (r.error) throw r.error;
  return r.status ?? 1;
}

function build(argv = []) {
  const update = argv.includes('--update');
  const force = argv.includes('--force');
  const repoArg = argv.find((a) => !a.startsWith('--')) || '.';
  const repo = path.resolve(repoArg);
  if (!fs.existsSync(repo)) { console.error(`grove build: no such directory: ${repo}`); return 1; }
  const out = path.join(repo, 'graphify-out');
  const graph = path.join(out, 'graph.json');
  const grove = path.join(out, 'grove.json');

  // --update: re-extract only what changed via `graphify update` (no LLM). Needs an existing
  // graph, so on a first build we fall back to the full run.
  const incremental = update && fs.existsSync(graph);
  if (update && !incremental) console.error('[grove build] no existing graph; doing a full build');
  console.error(incremental
    ? `[grove build] 1/3 code graph (graphify update, incremental, no LLM key needed)`
    : `[grove build] 1/3 code graph (graphify --code-only, no LLM key needed)`);
  let status;
  try {
    status = run('graphify', incremental ? ['update', repo, ...(force ? ['--force'] : [])] : [repo, '--code-only']);
  }
  catch (e) {
    if (e.code !== 'ENOENT') throw e;
    console.error('grove build: graphify not found. Install it with:\n'
      + '  uv tool install graphifyy     (or: pipx install graphifyy)');
    return 127;
  }
  if (status !== 0 || !fs.existsSync(graph)) { console.error('grove build: graphify failed'); return status || 1; }

  console.error(`[grove build] 2/3 link notes to code (deterministic, 0 dangling)`);
  status = run(process.execPath, [path.join(SRC, 'link.mjs'), repo, graph, '--out', grove], { stdio: ['inherit', 'ignore', 'inherit'] });
  if (status !== 0) return status;

  console.error(`[grove build] 3/3 fuse into one graph`);
  status = run(process.execPath, [path.join(SRC, 'merge.mjs'), graph, grove]);
  if (status !== 0) return status;

  console.error(`\nready: ${path.join(out, 'grove-graph.json')}\ntry:   grove context "why does <something> work this way?"`);
  return 0;
}

// Per-command help: `grove <cmd> --help` prints that command's usage and exits, instead of
// handing "--help" to the command (where `grove init --help` used to write files).
const USAGE = {
  init: 'grove init [repoDir] [--dry-run]\n  Write .mcp.json and a CLAUDE.md snippet so agents use grove automatically.\n  --dry-run     print what would change, write nothing',
  build: 'grove build [repoDir] [--update] [--force]\n  Build graphify-out/grove-graph.json. --update re-extracts only changed code.',
  context: 'grove context "<question>" [--graph <g>] [--repo <dir>] [--budget N] [--json] [--vector] [--no-fresh]\n  Print code plus the design notes that explain it.\n  --budget N    approx token budget (default 1800)\n  --json        machine-readable output\n  --vector      plain keyword/vector baseline instead of graph traversal\n  --no-fresh    skip the git staleness check on returned notes',
  note: 'grove note "<title>" --why "..." --files a.ts --symbols fn [--body "..."] [--refs a,b] [--graph <g>] [--repo <dir>] [--dir <d>] [--json]\n  Record a decision as a graph-linked note. Misspelled options are rejected.',
  stale: 'grove stale [--graph <g>] [--repo <dir>] [--json] [--strict] [--brief]\n  Flag notes whose linked code changed. --strict: exit 1 stale, 2 missing.\n  --brief       one line per note instead of every changed file',
  stats: 'grove stats [--graph <g>] [--json]\n  Graph summary; re-checks 0 dangling edges (exit 1 if any).',
  mcp: 'grove mcp\n  Stdio MCP server (grove_context, grove_note, grove_stale).',
  doctor: 'grove doctor [repoDir]\n  Check your setup and print the fix for anything wrong.',
  link: 'grove link <repoDir> <graph.json> [--out grove.json]\n  Lower level: resolve note mentions to real code nodes (no dangling edges). `grove build` runs this for you.',
  merge: 'grove merge <graph.json> <grove.json> [--out grove-graph.json]\n  Lower level: fold the note layer into a graphify-schema graph. `grove build` runs this for you.',
  explain: 'grove explain <grove.json> <file-or-symbol-substring>\n  Lower level: which notes explain code matching the substring?',
  query: 'grove query neighbors|explain|search <term>\n  Lower level: one-shot graph query. Graph: ./graphify-out/grove-graph.json or $GROVE_GRAPH.',
};

// Options accepted by the commands that take only a directory. Anything else starting with '-'
// is a typo (`grove build --updtae` used to silently do a full rebuild), so fail with the usage.
const OPTS = { build: ['--update', '--force'], init: ['--dry-run'], doctor: [], mcp: [] };
function badOption(c, a) {
  const o = a.find((x) => x.startsWith('-') && !OPTS[c].includes(x));
  if (!o) return false;
  const near = closest(o, OPTS[c]);
  console.error(`grove ${c}: unknown option '${o}'${near ? ` — did you mean '${near}'?` : ''}\n\n${USAGE[c]}`);
  return true;
}

// Closest command within edit distance 2 (typo suggestions), or null.
function closest(word, names) {
  const dist = (a, b) => {
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length];
  };
  let best = null, bestD = 3;
  for (const n of names) { const d = dist(word, n); if (d < bestD) { best = n; bestD = d; } }
  return best;
}

const [cmd, ...args] = process.argv.slice(2);
if (USAGE[cmd] && args.some((a) => a === '-h' || a === '--help')) { console.log(USAGE[cmd]); process.exit(0); }
if (cmd === 'help' && USAGE[args[0]]) { console.log(USAGE[args[0]]); process.exit(0); }
if (!cmd || cmd === '-h' || cmd === '--help' || cmd === 'help') { console.log(HELP); process.exit(0); }
if (cmd === '-v' || cmd === '-V' || cmd === '--version' || cmd === 'version') {
  console.log(JSON.parse(fs.readFileSync(path.join(SRC, '..', 'package.json'), 'utf8')).version);
  process.exit(0);
}
if (OPTS[cmd] && badOption(cmd, args)) process.exit(1);
if (cmd === 'build') process.exit(build(args));
if (!COMMANDS[cmd]) {
  const near = closest(cmd, ['build', ...Object.keys(COMMANDS)]);
  console.error(`grove: unknown command '${cmd}'${near ? `\n\nDid you mean 'grove ${near}'?` : `\n\n${HELP}`}`);
  process.exit(1);
}
process.exit(run(process.execPath, [path.join(SRC, COMMANDS[cmd]), ...args]));
