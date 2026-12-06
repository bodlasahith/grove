# Roadmap

What's next for grove, roughly in priority order. Work is picked from the top.
Have a use case that should jump the queue? [Open an issue](https://github.com/bodlasahith/grove/issues).

## Next

- [ ] **Auto-capture setup** — `grove init` writes the MCP registration and a `CLAUDE.md` snippet so
      the agent calls `grove_note` on non-obvious decisions without being told each session.
- [ ] **Incremental rebuild** — re-link notes after code changes without a full graphify run
      (`grove build --update`, using `graphify update`).
- [ ] **CI example** — a GitHub Action that runs `grove stale --strict` so stale notes fail the build.
- [ ] **`.rst` / `.txt` notes** — Python projects keep docs in reStructuredText; grove only links markdown today.
- [ ] **Terminal demo** — a 30-second recording of `grove build` + `grove context` for the README.
- [ ] **Dense baseline at scale** — run the stratified embedding comparison across the 22-repo set
      (`experiments/embed/dense-strat.mjs`).
- [ ] **npm package** — publish under an available name (`grove` is taken) so `npx <name>` works.

## Done

See [CHANGELOG.md](CHANGELOG.md).
