# Roadmap

What's next for grove, roughly in priority order. Work is picked from the top.
Have a use case that should jump the queue? [Open an issue](https://github.com/bodlasahith/grove/issues).

## Next

- [ ] **Terminal demo** — a 30-second recording of `grove build` + `grove context` for the README.
- [ ] **Dense baseline at scale** — run the stratified embedding comparison across the 22-repo set
      (`experiments/embed/dense-strat.mjs`).
- [ ] **npm package** — publish under an available name (`grove` is taken) so `npx <name>` works.
      Pre-publish checks are done (`npm run check`); remaining: pick a name and `npm publish` (needs the maintainer's npm login).

## Blocked on the maintainer

All three "Next" items need something an unattended run doesn't have (a screen recording, the 22-repo
embedding workspace, an npm login). Until then the daily loop ships small, self-contained improvements.

## Done

See [CHANGELOG.md](CHANGELOG.md).
