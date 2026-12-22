# tsinter — agent entry point

Read [AGENTS.md](./AGENTS.md) first — build/test commands, repo layout, and
the testing contract live there. Three rules worth repeating because they
are absolute:

1. **Node is the oracle.** Corpus programs must match Node byte-for-byte;
   out-of-tier constructs refuse loudly with a named diagnostic — never
   miscompile, never fall back silently.
2. **Divergences are registered first.** Any deliberate difference from
   Node's observable behavior gets an `S###` entry in
   [SEMANTICS.md](./SEMANTICS.md) *before* the change merges.
3. **No tests on Joe's machine (beastie)**, not even one file, and no compiled
   test programs. Run them with
   `/home/joe/dev/tsinter-tools/heavy.sh <worktree> -- <command>`; if no host
   is free, wait. Repeat this in every agent and reviewer brief.

Current focus and what to build next: [docs/roadmap.md](./docs/roadmap.md).
