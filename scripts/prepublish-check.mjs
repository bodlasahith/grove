#!/usr/bin/env node
// Pre-publish sanity check (runs via `npm publish` → prepublishOnly).
//
// Catches the mistakes that make a published CLI useless: a `bin` entry pointing at a
// missing or non-executable file, a missing shebang, or a `files` list that drops a
// module the CLI imports. Plain Node, no dependencies.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const problems = [];

for (const [name, rel] of Object.entries(pkg.bin || {})) {
  const f = path.join(ROOT, rel);
  if (!fs.existsSync(f)) { problems.push(`bin '${name}' -> ${rel}: file missing`); continue; }
  if (!fs.readFileSync(f, 'utf8').startsWith('#!/usr/bin/env node')) problems.push(`bin '${name}' -> ${rel}: no node shebang`);
  if (!(fs.statSync(f).mode & 0o111)) problems.push(`bin '${name}' -> ${rel}: not executable (chmod +x)`);
}

// Every relative import in src/ must resolve to a file inside a published path.
const published = (pkg.files || []).map((p) => path.join(ROOT, p));
for (const file of fs.readdirSync(path.join(ROOT, 'src')).filter((f) => f.endsWith('.mjs'))) {
  const full = path.join(ROOT, 'src', file);
  const text = fs.readFileSync(full, 'utf8');
  for (const m of text.matchAll(/(?:from|import\()\s*['"](\.[^'"]+)['"]/g)) {
    const target = path.resolve(path.dirname(full), m[1]);
    if (!fs.existsSync(target)) problems.push(`src/${file}: imports ${m[1]} which does not exist`);
    else if (!published.some((p) => target === p || target.startsWith(p.endsWith(path.sep) ? p : p + path.sep))) {
      problems.push(`src/${file}: imports ${m[1]}, which is not in package.json "files"`);
    }
  }
}

const v = spawnSync(process.execPath, [path.join(ROOT, 'src', 'cli.mjs'), '--version'], { encoding: 'utf8' });
if (v.status !== 0 || v.stdout.trim() !== pkg.version) problems.push(`'grove --version' printed '${(v.stdout || '').trim()}', expected ${pkg.version}`);

if (problems.length) { console.error('prepublish check failed:\n  - ' + problems.join('\n  - ')); process.exit(1); }
console.log(`prepublish check ok: ${Object.keys(pkg.bin).length} bins, grove ${pkg.version}`);
