# tsinter

**TypeScript, sintered into WebAssembly.**

tsinter compiles ordinary TypeScript to compact
[WasmGC](https://github.com/WebAssembly/gc) modules. What it compiles behaves
byte for byte like Node; what it can't compile it refuses with a named error.

**The goal is a compiler that itself runs inside WebAssembly**: TypeScript in,
wasm out, without leaving wasm. That is not built yet.

> **Status: pre-alpha, and being rebuilt.** The compiler in this repository
> matches Node on nearly all of our test programs, but it is far too slow on
> large programs, and no large real-world project runs yet. We are building a
> new foundation: each step done once, strongly typed programs first. See the
> [roadmap](docs/roadmap.md) and
> [what we learned from the first compiler](docs/first-compiler.md).

## Why

Nothing else occupies this spot (we looked hard):

- [Javy](https://github.com/bytecodealliance/javy) runs real JS in wasm, but
  only as QuickJS bytecode — no static tier, no types.
- [AssemblyScript](https://assemblyscript.org) compiles a TS-*like* dialect —
  a lookalike language with different semantics, no fallback for real TS.
- [ComponentizeJS](https://github.com/bytecodealliance/ComponentizeJS) embeds
  10 MB of SpiderMonkey per module.
- [scriptc](https://github.com/vercel-labs/scriptc) has the right compiler
  architecture — real tsc frontend, typed IR — but targets native
  executables, with no wasm story and no embedding API.

tsinter's bet: **real tsc in front, a typed IR in the middle, WasmGC out the
back** — and where the static tier must refuse a construct, it refuses with a
named diagnostic instead of silently meaning something different.

## Architecture (the current compiler)

```
TypeScript source
      │  tsc (real TypeScript typechecker, standard tsconfig)
      ▼
 typed IR        ← validated on every compile; version-fenced; serializable;
      │            generics monomorphized, unions tagged, closures explicit
      ▼
 WasmGC backend  ← this repo's new work (packages/compiler/src/backend/wasm)
      ▼
 .wasm module    ← standalone; exports = your exported functions
```

Semantics are pinned by a **differential corpus with Node as the oracle** —
no golden files. Every corpus program must behave byte-for-byte like Node, or
be refused with a named diagnostic. Deliberate divergences are recorded in
[`SEMANTICS.md`](SEMANTICS.md); code may not cite an entry that
does not exist.

## Provenance

tsinter is an Apache-2.0 fork of
[vercel-labs/scriptc](https://github.com/vercel-labs/scriptc) (forked at
v0.0.18). What we keep, and what changes:

| | scriptc | tsinter |
|---|---|---|
| Frontend | tsc → typed IR | **kept** (upstream tracked for fixes) |
| IR + validator | typed, versioned, runtime-free | **kept** |
| Test method | differential vs Node, no golden files | **kept** |
| Backends | LLVM/C → native executables | **replaced**: WasmGC (LLVM/C deleted at N4) |
| Runtime | C (refcount, fibers, kqueue, mbedTLS) | **replaced**: host GC, state-machine async |
| Output | native binaries | **standalone wasm modules**, or a Linux executable translated from one (`wasm-native`, the default) |
| Node platform APIs (fs, net, http…) | supported | out of scope — refused with named diagnostics |

The wasm lane now stands alone: a flagless build is `wasm-native` (the wasm
module translated to C and linked with a native runner), `--backend wasm`
writes the module itself, and `--backend c|llvm`, `--from-c`, `--ffi` and
format-1 `--lib` profiles are removed (each is an error naming it). The old
C and LLVM backends, their C runtime and FFI were deleted at N4; commit
`16658d6d` is the last that has them. The native build runs on Linux; on
macOS and Windows use `--backend wasm`.

## License

[Apache-2.0](LICENSE). Original work copyright the scriptc authors (Vercel
Labs); modifications copyright tsinter contributors.
