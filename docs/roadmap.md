# tsinter roadmap

Decided by Joe on 2026-12-31. It replaces the roadmap of 2026-12-17, which is at commit `9c730055d`.
Why we changed course: [first-compiler.md](./first-compiler.md).

**The goal:** TypeScript in, WebAssembly out, and the compiler itself runs inside WebAssembly
(GH #1239). The first customer is Playweft's game scripting, where tsinter is to replace QuickJS.

| Step | What | Done when |
|---|---|---|
| **1. Foundation** | All valid TypeScript syntax first, checked against TypeScript's own list of syntax kinds and its conformance tests. Then a compiler that does each step once: read, types, facts about the whole program, decide at each place, generate. Next to the old one, not inside it. | every kind of syntax is handled; small programs match Node; each function is generated once; compile time stays within its limit |
| **2. Strict mode** | All of that syntax, but only strongly typed code. Everything else is refused with a clear error. | Playweft's library, then its first real game, build and behave as in Node. Code that lacks types gets them, as good TypeScript would anyway; nothing else is changed for tsinter |
| **3. Unsure types** | A general form, slower but always right, used only at the places that need it. | ordinary projects run: first 1, then 10 of the ten most popular Node-runnable TypeScript projects |
| **4. Inside WebAssembly** | The compiler runs in a wasm host, then in a browser. | one command compiles without Node and without a native program |

Step 3 is built last but planned from the start: its general form must fit beside the typed one. Step 4
shapes step 1: nothing in the new compiler may depend on Node or on child processes.

**Being measured first** (no decision yet):
- the language: Rust if one of the Rust ports of TypeScript's checker proves right and fast enough
- why passes of the old compiler get slower, so that the new one doesn't repeat it

**Paused:** fixes to the old compiler, and the top-10 projects until step 3. The old compiler stays
until the new one can do its work.

**Not used:** QuickJS inside compiled programs. The browser and native targets stay goals; wasm and
native must behave the same.
