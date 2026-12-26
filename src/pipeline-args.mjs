// Grove — shared argument/file checks for the lower-level pipeline tools (link, merge, explain).
//
// Before this, `grove merge --outt x` tried to read a file called "--outt" and died with a stack
// trace, and a wrong graph path did the same. Now: unknown options and missing files exit 1 with
// one readable line (plus the usage line for option mistakes).

import fs from 'node:fs';
import path from 'node:path';

// Parse `[--out <file>]` from the args after the positionals. Exits 1 on anything else.
export function parseOut(tool, usage, rest) {
  let out = null;
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--out') {
      if (rest[i + 1] === undefined || rest[i + 1].startsWith('--')) fail(tool, usage, `'--out' needs a file path`);
      out = path.resolve(rest[++i]);
    } else fail(tool, usage, `unexpected argument '${rest[i]}'`);
  }
  return out;
}

function fail(tool, usage, msg) {
  console.error(`grove ${tool}: ${msg}\n\n${usage}`);
  process.exit(1);
}

// Read and parse a JSON file, or exit 1 with a one-line reason.
export function readJson(tool, file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) {
    const why = e.code === 'ENOENT' ? 'no such file (run `grove build` first)' : e instanceof SyntaxError ? 'not valid JSON' : e.message;
    console.error(`grove ${tool}: can't read ${file}: ${why}`);
    process.exit(1);
  }
}
