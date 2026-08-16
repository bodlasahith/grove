// Pilot — extract gold-candidate items from a repo's grove.json.
//
// Each topical note that links to >=2 distinct code files becomes a candidate:
//   { repo, note_path, note_title, gold_files (<=CAP by strength), excerpt }
// A subagent later turns each into an intent-phrased question. gold_files come from the
// note's `mentions` structure (ground truth: the code this note is about); the retrievers
// are never handed those edges to find code — they seed from the question text.
//
// Usage: node extract-candidates.mjs <repoDir> <grove.json> <repoName>

import fs from 'node:fs';
import path from 'node:path';

const [, , repoDir, grovePath, repoName] = process.argv;
const grove = JSON.parse(fs.readFileSync(grovePath, 'utf8'));

// group edges by note; count how strongly each note references each code file
const byNote = new Map();
for (const e of grove.edges) {
  if (!byNote.has(e.src)) byNote.set(e.src, new Map());
  const files = byNote.get(e.src);
  const prev = files.get(e.dst_file) || { count: 0, conf: 0 };
  files.set(e.dst_file, { count: prev.count + 1, conf: Math.max(prev.conf, e.confidence) });
}
const noteById = new Map(grove.note_nodes.map((n) => [n.id, n]));

const CAP = 4;               // max gold files per question
const MIN_FILES = 2;         // need >=2 distinct code files to make recall meaningful
const MAX_FILES = 40;        // skip mega-notes that touch half the repo (not a focused Q)

// generic files that are never a meaningful "answer" (config, types, manifests, lockfiles)
const GENERIC = /(^|\/)(package\.json|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|tsconfig[^/]*\.json|.*\.d\.ts|.*\.lock|Makefile|LICENSE.*)$/i;
// process/meta notes that don't explain behaviour, and translated doc dirs (dupes)
const PROCESS_NOTE = /(^|\/)(\.github\/|CONTRIBUTING|CODE_OF_CONDUCT|SECURITY|CHANGELOG|HISTORY|PULL_REQUEST|ISSUE_TEMPLATE|AUTHORS|GOVERNANCE)|\/(zh-CN|zh-TW|zh|ja|ko|fr|de|es|pt-BR|ru|it|tr)\//i;

// document frequency: how many notes link each file (ubiquitous files are non-discriminating)
const fileDF = new Map();
for (const files of byNote.values()) for (const f of files.keys()) if (f) fileDF.set(f, (fileDF.get(f) || 0) + 1);

const candidates = [];
for (const [noteId, files] of byNote) {
  const note = noteById.get(noteId);
  if (!note || PROCESS_NOTE.test(note.path)) continue;
  let distinct = [...files.entries()].filter(([f]) => f && !GENERIC.test(f));
  if (distinct.length < MIN_FILES || distinct.length > MAX_FILES) continue;
  // rank by note-specificity: strong for this note, rare across notes
  const spec = ([, v], f) => v.count / (1 + Math.log(fileDF.get(f) || 1));
  distinct.sort((a, b) => spec(b, b[0]) - spec(a, a[0]));
  const gold_files = distinct.slice(0, CAP).map(([f]) => f);

  let excerpt = '';
  try {
    const lines = fs.readFileSync(path.join(repoDir, note.path), 'utf8').split('\n');
    excerpt = lines.slice(0, 60).join('\n').slice(0, 2400);
  } catch { /* skip */ }
  if (!excerpt.trim()) continue;

  candidates.push({ repo: repoName, note_id: noteId, note_path: note.path, note_title: note.label, gold_files, excerpt });
}

// prefer notes with richer linkage; cap candidates per repo for the pilot
candidates.sort((a, b) => b.gold_files.length - a.gold_files.length);
const picked = candidates.slice(0, 8);
process.stdout.write(JSON.stringify(picked, null, 2));
console.error(`${repoName}: ${byNote.size} linked notes -> ${candidates.length} candidates -> ${picked.length} picked`);
