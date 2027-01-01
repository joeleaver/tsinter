# tsinter: agent entry point

TypeScript in, WebAssembly out; in the end the compiler itself runs inside WebAssembly. We are
building a **new compiler** that does each step once. The one under `packages/compiler` is the old
one: fixes to it are paused. What comes next: [docs/roadmap.md](./docs/roadmap.md). Commands, layout
and how work lands: [AGENTS.md](./AGENTS.md).

## Always

1. **Node is the oracle.** An accepted program behaves as in Node, byte for byte. Anything else is
   refused with a named error, never silently wrong.
2. **Divergences first:** a deliberate difference from Node gets an `S###` entry in
   [SEMANTICS.md](./SEMANTICS.md) before it merges.
3. **No tests, lint, typecheck or compiled programs on Joe's machine (beastie).** Use
   `/home/joe/dev/tsinter-tools/heavy.sh <worktree> -- <command>`. Repeat this in every brief.

## Rules for the new compiler

Each one answers a mistake we made ([docs/first-compiler.md](./docs/first-compiler.md) tells the story;
read it when you design a part, not every time).

1. **Nothing starts again.** No second try after a refusal, no switch for the whole program. A missing
   fact belongs in an earlier step. The foundation must include a counter that
   fails the build when a function is generated twice (not built yet).
2. **Compile time is a feature.** The foundation must include a time limit for a large program,
   checked at every landing (not built yet). Over the limit is red, like a wrong answer.
3. **One table converts values.** No construct converts between representations on its own.
4. **Second mistake with the same cause: stop patching it.** No third patch. Write
   down the cause and change the design, even if that holds up other work.
5. **No special cases.** No code that exists only so that one program, test or call site passes. If a
   rule of ours forces one, stop and report it; the master takes the rule to Joe.
6. **Real programs are the measure.** Playweft's library and a real game are compiled from as early as
   possible; small tests only guard what works.
7. **Show the cost.** A PR that adds a step over the whole program says what it costs in time and
   code, and what it replaces.
8. **Refusals follow the compiler's own clear rules.** It may refuse what the old one accepts, but only
   under a written rule about the language, decided at that place, and the error names the rule. "Generating it didn't work" is never a reason to refuse; that is a bug.
9. **Port, don't invent.** For anything Node, V8, TypeScript or another project has solved, port that
   code, or use a Rust port that exists if its license allows. Keep its structure, and name the source,
   version and license in the file and in the notices. A design of our own needs a written reason.
10. **No syntax is a surprise.** The compiler handles every valid TypeScript syntax; a form is never
   refused just because nobody thought of it. TypeScript's own list of syntax kinds and its conformance
   tests are the checklist. The code must name every kind, so that a missing one doesn't compile.

## Tests

The old compiler had 557 test files and a 50-minute run, and real programs still broke. So:

1. **Test what comes out, not how.** A test is a TypeScript program whose output must equal Node's, or one
   that must be refused under a named rule. Steps inside the compiler get no tests of their own.
2. **Few programs, each covering a lot.** Extend one before adding one. Not one compile per case.
3. **Node's answers are recorded,** and made again only when the program or Node's version changes.
4. **Time limits:** 2 minutes per PR, 5 per landing. Over it, make it faster or take tests out; never
   raise the limit without Joe.
5. **Never pin a mistake.** No test expects an answer that differs from Node's, unless `SEMANTICS.md` or a
   written refusal rule says so.
6. **Big checks run once per finished part,** not per merge: TypeScript's conformance tests, test262, the
   old corpus (`tests/corpus`), real games. The result goes in the PR.
7. **A fixed bug gets no test by default.** First make it impossible; add a test only if it could come back
   unnoticed and really hurt.

## Docs

- This file and AGENTS.md together stay under 8 KB. Add a line, remove a line.
- One roadmap, rewritten when plans change. No status logs in the repo: history is in git and PRs.
- A design note says at the top whether it is a plan, built or outdated. Delete it once the code
  explains itself.
