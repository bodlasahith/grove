# Changelog

## 2027-01-01

- `grove note "title"` with neither `--why` nor `--body` now exits 1 with a one-line hint instead of silently writing a note that contains only its title (useless to a future agent). Notes with a rationale are unaffected.

## 2026-12-31

- A missing or corrupt graph file no longer dumps a Node stack trace. `grove stats`, `stale`, `context`, `note`, `query` (and the MCP tools) now print one line, e.g. `grove stats: graph .../grove-graph.json is not valid JSON (rebuild it with: grove build)`, and exit 1. Typically hit after an interrupted build or a typo in `--graph`.

## 2026-12-30

- `grove help` now lists what was missing: `grove stale --brief`, the `grove version` command, and the fact that every command answers `--help`. The top-level help had drifted behind the commands.

## 2026-12-29

- `grove stale --brief` prints one line per drifted note (`stale  README.md  src/link.mjs +9 more`) plus a one-line summary, instead of listing every changed file. Handy when many notes are stale. `--strict` exit codes are unchanged; `--json` ignores it.

## 2026-12-28

- The MCP tools now tolerate sloppy arguments from agents. `grove_note` with `files: "src/retry.ts"` (a string instead of an array) used to split it into one "file" per character, so the note was written but linked to nothing; a string is now treated as one path (comma-separated works too). A non-string `question`/`title`, or non-object `arguments`, no longer produces an opaque `TypeError`.

## 2026-12-27

- `grove mcp` no longer dies on malformed input. A stray `null` (or any non-object) line used to crash the server with a stack trace, ending the agent's session; unparseable lines were silently dropped, leaving the client waiting forever. They now get proper JSON-RPC errors (-32600 invalid request, -32700 parse error) and the server keeps running.

## 2026-12-26

- `grove version` now works alongside `grove --version` / `-v` / `-V`, and `grove help` lists it. The MCP server also reports the real package version to clients; it was hardcoded as 0.1.0 and disagreed with the CLI's 0.0.1.

## 2026-12-25

- `grove link`, `grove merge` and `grove explain` no longer crash with a stack trace on a typo or a wrong path. A misspelled option (`grove merge --outt x`) or a missing `--out` value prints the usage line (exit 1); a missing or corrupt graph file prints one line ("can't read …: no such file (run `grove build` first)"); a nonexistent repo dir is named in the error.

## 2026-12-24

- `grove query` now fails loudly on mistakes. A missing term (`grove query search`) used to match everything or the first node; an unknown subcommand (`grove query serch foo`) printed usage but exited 0. Both now exit 1 with a "did you mean 'search'?" hint. `grove explain` with a missing graph file prints a one-line "run `grove build` first" instead of a stack trace.

## 2026-12-23

- `grove link`, `grove merge`, `grove explain` and `grove query` now answer `--help` and `grove help <command>` with their own usage line. Before, `grove query --help` failed with a misleading "no grove graph found" error and `grove help link` just reprinted the general help.

## 2026-12-22

- `grove build`, `grove init`, `grove doctor` and `grove mcp` now reject misspelled options. Before, `grove build --updtae` silently did a slow full rebuild and `grove init --dry-rn` wrote files instead of previewing; now they error with a "did you mean '--update'?" hint and the usage line (exit 1). `grove init --help` also documents `--dry-run`.

## 2026-12-21

- `grove note` now rejects mistakes instead of writing a bad note. A misspelled option (`--whi "..."`) used to be folded into the note's title, so the rationale was silently lost; it now errors with the usage line (exit 1). An option with no value (`--why` at the end) is also an error. `grove note --help` lists every option.

## 2026-12-20

- `grove stale` and `grove stats` now reject misspelled options instead of ignoring them. Before, `grove stale --strcit` in CI exited 0 and checked nothing, so a typo could silently disable your drift check. It now errors with the usage line (exit 1). A `--graph` / `--repo` with no value is also an error.

## 2026-12-19

- `grove context` now rejects mistakes instead of guessing: a misspelled option (`--buget 500`) used to be silently added to your question and returned wrong results; it now errors with the usage line. `--budget` needs a positive number. `grove context --help` lists every option (`--budget`, `--json`, `--vector`, `--no-fresh`).

## 2026-12-18

- Empty answers are now explicit: when `grove context` (and the `grove_context` MCP tool) finds nothing for a question, it says so and suggests what to try (use identifiers instead of prose, or `grove build --update`), instead of printing a blank "0 sources" block that an agent could mistake for "no such code".

## 2026-12-17

- Typo help: `grove statz` now says "Did you mean 'grove stats'?" instead of dumping the whole help text. Also added `grove help <command>` as a synonym for `grove <command> --help`.

## 2026-12-16

- `grove <command> --help` now prints that command's usage and exits. Before, `grove init --help` treated `--help` as a directory and wrote `.mcp.json` and `CLAUDE.md` into your repo, and other commands failed with a "no graph" error. Also fixed the top-level help, which listed only two MCP tools (it now lists `grove_stale` too).

## 2026-12-15

- `grove stats`: a one-screen summary of your built graph (code nodes, notes, note→code edges) that also re-checks grove's 0-dangling-edges promise against the actual file, and lists any notes that link to no code (so won't show up in `grove context`). Exit 1 if an edge dangles; `--json` for scripts.

## 2026-12-14

- New MCP tool `grove_stale`: an agent can now ask which design notes have drifted from the code they explain (code changed since the note was written, or the code is gone) before trusting an old "why", and is told to re-capture them with `grove_note`. Same check as `grove stale`, no CLI change.

## 2026-12-13

- `grove doctor`: one command that checks your setup (Node version, graphify installed, graph built and not older than your last commit, agent wired up in `.mcp.json` and `CLAUDE.md`) and prints the exact fix for anything wrong. Read-only; exits 1 if something needs fixing.

## 2026-12-12

- npm publish prep (first slice): `npm run check` / `prepublishOnly` verifies every `bin` exists, is executable and has a shebang, that every import in `src/` ships in the package, and that `grove --version` works, so a broken release can't go out. Added `homepage` and `bugs` to package.json. No change to CLI behavior.

## 2026-12-10

- `.rst` and `.txt` notes: grove now links reStructuredText and plain-text docs (common in Python projects) to code the same way as markdown, with rst titles picked up. Tooling files like `requirements.txt` and `robots.txt` are ignored.

## 2026-12-09

- CI example: `examples/grove-stale.yml` is a ready-to-copy GitHub Action that builds the graph and runs `grove stale --strict`, so a PR fails when a design note has drifted from its code (exit 1 stale, 2 missing code).

## 2026-12-08

- `grove build --update`: after editing code, refresh the graph incrementally (graphify's no-LLM `update`) and re-link your notes, instead of a full rebuild. Falls back to a full build if there is no graph yet; add `--force` after deleting code.

## 2026-12-07

- `grove init`: one command to wire up your agent. It registers the MCP server in `.mcp.json` (other servers untouched) and adds a short `CLAUDE.md` block telling the agent to call `grove_context` first and `grove_note` on non-obvious decisions. Safe to re-run; `--dry-run` previews.

## 2026-12-06

- Repo is public. Install from GitHub: `npx github:bodlasahith/grove --help`.

## 2026-11-25

- `grove` command: one entry point for every tool (`grove build`, `context`, `note`, `stale`, `mcp`, …).
- `grove build`: graphify → link → merge in one step, with an install hint if graphify is missing.
- README quickstart, including Claude Code MCP setup.
- MIT license.
- Fixed `grove query` defaulting to a hardcoded path.
- `experiments/RESULTS.md` regenerated at the canonical 1800-token budget (recall 44/44, why-note 0% → 75%).

## Earlier

Phases 1–4 (linker, context CLI + MCP, write-back, freshness) and the benchmark studies:
see the [README](README.md#status) and [`experiments/PAPER.md`](experiments/PAPER.md).
