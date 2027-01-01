#!/usr/bin/env node
// Grove — `grove stale`: audit which notes have drifted out of sync with the code they
// explain. grove promises 0 dangling edges at build; this is the read-time companion —
// it tells you which "why" notes may now be lying, before an agent trusts one.
//
//   grove stale                     # audit ./graphify-out/grove-graph.json (or $GROVE_GRAPH)
//   grove stale --graph <g> --repo <dir> [--json] [--strict] [--brief]
//
// --brief: one line per note (`stale  <note>  <first file> +N more`) instead of every file.
// --strict: exit 1 if any note is stale, 2 if any linked code is missing (for CI).

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolveGraphPath, readGraph } from './retrieve.mjs';
import { auditGraph } from './freshness.mjs';
import path from 'node:path';

const USAGE = 'usage: grove stale [--graph <path>] [--repo <dir>] [--json] [--strict] [--brief]';

// Unknown options used to be ignored, so a typo like `--strcit` in CI exited 0 and
// silently checked nothing. Reject them (and value flags missing their value) instead.
function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--graph' || a === '--repo') {
      const v = argv[++i];
      if (!v || v.startsWith('--')) { console.error(`grove stale: ${a} needs a value\n${USAGE}`); process.exit(1); }
      o[a.slice(2)] = v;
    }
    else if (a === '--json') o.json = true;
    else if (a === '--strict') o.strict = true;
    else if (a === '--brief') o.brief = true;
    else { console.error(`grove stale: unknown ${a.startsWith('-') ? 'option' : 'argument'} '${a}'\n${USAGE}`); process.exit(1); }
  }
  return o;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  let graphPath;
  try { graphPath = resolveGraphPath(opts.graph); }
  catch (e) { console.error('grove stale: ' + e.message); process.exit(1); }
  const repoRoot = opts.repo ? path.resolve(opts.repo) : path.resolve(path.dirname(graphPath), '..');
  let graph;
  try { graph = readGraph(graphPath); }
  catch (e) { console.error('grove stale: ' + e.message); process.exit(1); }

  const { method, results } = auditGraph({ graph, repoRoot });
  const missing = results.filter((r) => r.status === 'missing');
  const stale = results.filter((r) => r.status === 'stale');
  const unknown = results.filter((r) => r.status === 'unknown');
  const fresh = results.filter((r) => r.status === 'fresh');

  if (opts.json) {
    console.log(JSON.stringify({ method, counts: { missing: missing.length, stale: stale.length, fresh: fresh.length, unknown: unknown.length }, results }, null, 2));
  } else if (opts.brief) {
    // Compact audit: one line per problem note, so a long list stays scannable.
    const more = (n) => (n > 1 ? ` +${n - 1} more` : '');
    for (const r of missing) console.log(`missing  ${r.note}  ${r.missing[0]}${more(r.missing.length)}`);
    for (const r of stale) console.log(`stale    ${r.note}  ${r.changed[0].file}${more(r.changed.length)}`);
    console.log(`${missing.length} missing, ${stale.length} stale, ${unknown.length} unknown, ${fresh.length} fresh (${results.length} linked notes, via ${method})`);
  } else {
    console.log(`\nGrove — note freshness   (${results.length} linked notes, via ${method})\n`);
    if (missing.length) {
      console.log(`✗ MISSING — linked code no longer exists (${missing.length}):`);
      for (const r of missing) console.log(`    ${r.note}\n        gone: ${r.missing.join(', ')}`);
      console.log('');
    }
    if (stale.length) {
      console.log(`⚠ STALE — code changed since the note was written (${stale.length}):`);
      for (const r of stale) console.log(`    ${r.note}\n        ${r.changed.map((c) => `${c.file} (${c.why})`).join('\n        ')}`);
      console.log('');
    }
    if (unknown.length) console.log(`?  UNKNOWN — not in git, no reliable timestamp (${unknown.length})\n`);
    console.log(`✓ FRESH — ${fresh.length} note${fresh.length === 1 ? '' : 's'} in sync with their linked code.`);
    if (method === 'mtime') console.log(`\n  (no git repo detected — used file mtimes, which are less reliable. Commit for accurate results.)`);
    if (stale.length || missing.length) console.log(`\n  Re-capture a stale note with \`grove note "<title>" --why "..." --files <file>\` to refresh it.`);
  }

  if (opts.strict) process.exit(missing.length ? 2 : stale.length ? 1 : 0);
}
