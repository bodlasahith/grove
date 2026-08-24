# Grove demo

Two ways to see the thesis — *plain search finds the code, grove also finds the "why"* —
on a real repo.

## 1. Run it (terminal)

```bash
node experiments/demo.mjs                    # flagship question
node experiments/demo.mjs --id qr-generation # or: connect-flow, api-auth, …
node experiments/demo.mjs --q "how does the mobile app authenticate?"
```

Runs the **same** question through plain vector search and through grove's graph
retrieval, side by side, against a frozen snapshot of a real repo (the pinned waft
fixture — deterministic, no setup). Both find the answer code; only grove also surfaces
the design note that explains *why*. `--json` emits machine-readable output.

## 2. The explainer page

`index.html` is a self-contained, interactive explainer + live side-by-side (the same
demo data, baked in). It's published as an Artifact; open `index.html` or re-publish it
to view. Plain-language summary of the whole idea, for sharing.

Both draw on the real retrieval core in [`../src/retrieve.mjs`](../src/retrieve.mjs) and
the results written up in [`../experiments/PAPER.md`](../experiments/PAPER.md).
