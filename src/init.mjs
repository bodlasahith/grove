#!/usr/bin/env node
// Grove — `grove init [repoDir]`: one-step agent setup.
//
// Writes two things so the agent uses grove without being told each session:
//   1. .mcp.json   — registers the `grove` MCP server (merged; other servers untouched)
//   2. CLAUDE.md   — a short block telling the agent to call grove_context before
//                    changing unfamiliar code and grove_note on non-obvious decisions
// Idempotent: re-running updates the CLAUDE.md block in place (between markers) and
// never duplicates the MCP entry. `--dry-run` prints what would change, writes nothing.
//
// Usage: grove init [repoDir] [--dry-run]

import fs from 'node:fs';
import path from 'node:path';

const START = '<!-- grove:start -->';
const END = '<!-- grove:end -->';
const SNIPPET = `${START}
## Grove (graph memory)

- Before changing unfamiliar code, call the \`grove_context\` MCP tool with your question: it returns the code *and* the design notes that explain why it is the way it is.
- When you make a non-obvious decision (a tradeoff, a rejected alternative, a workaround), call \`grove_note\` with a title, the \`why\`, and the \`files\`/\`symbols\` it concerns, so the next session knows the reasoning.
- If \`grove_context\` flags a note as stale, treat it as a hint to re-check, not as fact.
${END}`;

const args = process.argv.slice(2);
const dry = args.includes('--dry-run');
const repo = path.resolve(args.find(a => !a.startsWith('--')) ?? '.');
if (!fs.existsSync(repo)) { console.error(`grove init: no such directory: ${repo}`); process.exit(1); }

const say = (verb, file) => console.log(`${dry ? 'would ' : ''}${verb} ${path.relative(process.cwd(), file) || file}`);
const write = (file, text) => { if (!dry) fs.writeFileSync(file, text); };

// 1. .mcp.json
const mcpFile = path.join(repo, '.mcp.json');
let mcp = {};
if (fs.existsSync(mcpFile)) {
  try { mcp = JSON.parse(fs.readFileSync(mcpFile, 'utf8')); }
  catch { console.error(`grove init: ${mcpFile} is not valid JSON; fix or remove it, then re-run`); process.exit(1); }
}
mcp.mcpServers ??= {};
const entry = { command: 'grove', args: ['mcp'] };
if (JSON.stringify(mcp.mcpServers.grove) === JSON.stringify(entry)) say('keep   ', mcpFile);
else { const had = !!mcp.mcpServers.grove; mcp.mcpServers.grove = entry; write(mcpFile, JSON.stringify(mcp, null, 2) + '\n'); say(had ? 'update ' : 'write  ', mcpFile); }

// 2. CLAUDE.md
const mdFile = path.join(repo, 'CLAUDE.md');
const md = fs.existsSync(mdFile) ? fs.readFileSync(mdFile, 'utf8') : '';
const s = md.indexOf(START), e = md.indexOf(END);
let next;
if (s !== -1 && e > s) next = md.slice(0, s) + SNIPPET + md.slice(e + END.length);
else next = md ? md.replace(/\n*$/, '\n\n') + SNIPPET + '\n' : SNIPPET + '\n';
if (next === md) say('keep   ', mdFile);
else { write(mdFile, next); say(md ? 'update ' : 'write  ', mdFile); }

if (!dry) console.log('\nnext: grove build   (then restart your agent so it picks up .mcp.json)');
