// Grove — freshness. grove guarantees 0 dangling edges at BUILD time; freshness extends
// that promise to READ time: a note whose linked code changed since the note was written
// may now explain code that no longer exists. Serving that silently is worse than silence,
// so we detect it and flag it — inline in retrieval, and as a `grove stale` audit.
//
// Signal: git. A note's "as-of" time = the last commit that touched the note file; a linked
// code file is "changed since" if its last commit is newer, OR it has uncommitted edits.
// Zero stored state, works on human-authored notes too. Falls back to mtime without git.
// Granularity is file-level (a v2 can use git blame on a node's line range).

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function git(repoRoot, args) {
  try {
    return execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch { return null; }
}

export function gitAvailable(repoRoot) {
  return git(repoRoot, ['rev-parse', '--is-inside-work-tree']) === 'true';
}

// last-commit unix time for a path (null if git has never committed it)
function lastCommitTime(repoRoot, rel, cache) {
  if (cache.has(rel)) return cache.get(rel);
  const out = git(repoRoot, ['log', '-1', '--format=%ct', '--', rel]);
  const t = out ? parseInt(out, 10) : null;
  cache.set(rel, Number.isFinite(t) ? t : null);
  return cache.get(rel);
}

// set of repo-relative paths with any working-tree change (modified/added/untracked/renamed).
// NB: porcelain lines have a fixed 3-char status prefix ("XY "), so we must NOT trim the
// line before slicing — the leading status space is significant.
function dirtySet(repoRoot) {
  let out;
  try {
    out = execFileSync('git', ['status', '--porcelain'], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch { return new Set(); }
  const dirty = new Set();
  for (const line of out.split('\n')) {
    if (line.length < 4) continue;
    let p = line.slice(3).trim();
    if (p.includes(' -> ')) p = p.split(' -> ')[1].trim(); // rename: take the new path
    dirty.add(p.replace(/^"|"$/g, ''));
  }
  return dirty;
}

function existsOnDisk(repoRoot, rel, corpus) {
  if (corpus) return Object.prototype.hasOwnProperty.call(corpus, rel);
  try { return fs.statSync(path.join(repoRoot, rel)).isFile(); } catch { return false; }
}
function mtime(repoRoot, rel) {
  try { return fs.statSync(path.join(repoRoot, rel)).mtimeMs / 1000; } catch { return null; }
}

// ---------- derive note -> linked code files from a fused grove graph ----------
export function noteLinks(graph) {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const links = new Map(); // noteId -> { noteFile, label, codeFiles:Set }
  for (const n of graph.nodes) {
    if (n.file_type === 'note' && n.source_file) {
      links.set(n.id, { noteFile: n.source_file, label: n.label, codeFiles: new Set() });
    }
  }
  for (const l of graph.links) {
    if (l.relation !== 'mentions') continue;
    const rec = links.get(l.source) || links.get(l.target);
    if (!rec) continue;
    const noteId = links.has(l.source) ? l.source : l.target;
    const other = byId.get(noteId === l.source ? l.target : l.source);
    if (other && other.source_file && other.file_type !== 'note') links.get(noteId).codeFiles.add(other.source_file);
  }
  return links;
}

// ---------- classify one note ----------
// ctx: { repoRoot, useGit, dirty, timeCache, corpus }
function classify(rec, ctx) {
  const { repoRoot, useGit, dirty, timeCache, corpus } = ctx;
  const missing = [], changed = [];
  const noteT = useGit ? lastCommitTime(repoRoot, rec.noteFile, timeCache) : mtime(repoRoot, rec.noteFile);
  for (const cf of rec.codeFiles) {
    if (!existsOnDisk(repoRoot, cf, corpus)) { missing.push(cf); continue; }
    // a note with no baseline time (uncommitted git note / mtime-less) was just written
    // against the current tree — only MISSING can apply, never "changed since".
    if (noteT == null) continue;
    if (useGit) {
      if (dirty.has(cf)) { changed.push({ file: cf, why: 'uncommitted edits' }); continue; }
      const codeT = lastCommitTime(repoRoot, cf, timeCache);
      if (codeT != null && codeT > noteT) changed.push({ file: cf, why: 'committed after the note' });
    } else {
      const codeT = mtime(repoRoot, cf);
      if (codeT != null && codeT > noteT + 1) changed.push({ file: cf, why: 'modified after the note (mtime)' });
    }
  }
  let status = 'fresh';
  if (missing.length) status = 'missing';
  else if (changed.length) status = 'stale';
  else if (!useGit && noteT == null) status = 'unknown';
  return { note: rec.noteFile, label: rec.label, status, missing, changed, method: useGit ? 'git' : 'mtime', linked: rec.codeFiles.size };
}

// ---------- public: audit a whole graph ----------
export function auditGraph({ graph, repoRoot, corpus = null }) {
  const useGit = gitAvailable(repoRoot);
  const ctx = { repoRoot, useGit, dirty: useGit ? dirtySet(repoRoot) : new Set(), timeCache: new Map(), corpus };
  const results = [];
  for (const rec of noteLinks(graph).values()) results.push(classify(rec, ctx));
  return { method: useGit ? 'git' : 'mtime', results };
}

// ---------- public: freshness for a specific set of surfaced note files ----------
// Used by the inline retrieval tag. `noteFiles` = the note source_files retrieval returned.
// Returns Map<noteFile, {status, changed, missing}>. Cheap: only the surfaced notes.
export function freshnessFor({ graph, repoRoot, noteFiles, corpus = null }) {
  const want = new Set(noteFiles);
  const out = new Map();
  if (!want.size) return out;
  const useGit = gitAvailable(repoRoot);
  const ctx = { repoRoot, useGit, dirty: useGit ? dirtySet(repoRoot) : new Set(), timeCache: new Map(), corpus };
  for (const rec of noteLinks(graph).values()) {
    if (!want.has(rec.noteFile)) continue;
    out.set(rec.noteFile, classify(rec, ctx));
  }
  return out;
}

// short human tag for an inline annotation, or '' if fresh/unknown
export function staleTag(f) {
  if (!f) return '';
  if (f.status === 'missing') return ` ⚠ STALE: linked code is gone (${f.missing.join(', ')})`;
  if (f.status === 'stale') return ` ⚠ may be stale — linked code changed since this note (${f.changed.map((c) => c.file).join(', ')})`;
  return '';
}
