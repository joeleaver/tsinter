# Agent guide

For agents and humans. Read [CLAUDE.md](./CLAUDE.md) too: it has the rules.

## Build and test

```bash
pnpm install && pnpm -r build     # build the workspace
pnpm lint && pnpm typecheck       # needs the build
pnpm vitest run <file>            # one test file
```

On Joe's machine only editing, git and one build at a time; everything else goes through
`/home/joe/dev/tsinter-tools/heavy.sh <worktree> -- <command>`. If no host is free, the run waits.

While working, run only the test files for what you changed. Corpus programs (`tests/corpus`) run under
Node and compiled; output and exit code must be equal. How to add one:
[tests/harness/README.md](./tests/harness/README.md) and the appendix of
[docs/first-compiler.md](./docs/first-compiler.md#appendix-working-on-the-old-compiler).

Source files stay under 700 lines; lint fails at 750. Split by responsibility.

## Where things live

- `packages/compiler`: the old compiler (frontend, typed IR, WasmGC backend). Before changing it, read
  the appendix of [docs/first-compiler.md](./docs/first-compiler.md#appendix-working-on-the-old-compiler)
- `packages/runtime`: the C that native builds link, and the headers
- `packages/cli`: `tsinter build | run | coverage`
- `tests/`: the corpus, diagnostics snapshots, the harness
- `SEMANTICS.md`: every deliberate difference from Node. 1.2 MB: search it, never load it
- `docs/`: [roadmap](./docs/roadmap.md), [CI](./docs/ci.md),
  [the first compiler](./docs/first-compiler.md), design notes, and the docs site
  (`docs/src`, own rules in `docs/AGENTS.md`)

## How work lands

Details and the check tiers: [docs/ci.md](./docs/ci.md). In short:

- Every change is a reviewed PR into `develop`, merged when its `PR tier` check is green. Nobody pushes
  to `develop` or `main`.
- A PR tests what it changes. No full suite, sweep or survey per PR.
- Each push to `develop` runs the full suite (`Landing tier`). Red: the merge is reverted at once, by
  PR.
- `main` is fast-forwarded to a `develop` commit whose landing run passed.

Bugs are GitHub issues on `joeleaver/tsinter` (always `gh -R joeleaver/tsinter`). They are public: no
private names, paths or security holes. Releases: [RELEASING.md](./RELEASING.md).
