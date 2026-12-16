# tsinter

Compile ordinary TypeScript and JavaScript to small, fast native executables — no Node, no V8, no JavaScript engine in the binary. What compiles behaves byte-for-byte like Node.

```console
$ cat fib.ts
function fib(n: number): number {
  return n < 2 ? n : fib(n - 1) + fib(n - 2);
}
console.log(fib(30));

$ tsinter run fib.ts
832040

$ tsinter build fib.ts -o fib && ./fib
832040
```

## Install

```console
$ npm install -g tsinter
```

Requires clang on the PATH (the `clang` package). The native build runs on Linux; on other hosts `--backend wasm` builds a WebAssembly module instead.

## Commands

- `tsinter build <file.ts>` — compile to a native executable
- `tsinter run <file.ts>` — compile and run
- `tsinter coverage <file.ts>` — what compiles statically, and why the rest doesn't

No annotations, no dialect, no special stdlib: the same TypeScript you run on Node, type-checked by the real TypeScript compiler. Programs outside the static tier can opt into `--dynamic`, which embeds a small JavaScript engine (~620KB) for the parts that can't be static; everything else fails the build with a specific error code and usually a rewrite hint.

The native build compiles the program to a WebAssembly module, translates the module to C and links it with a native runner; the module and its C translation are kept beside the executable. `--backend wasm` stops at the module. A program outside the supported tier fails the build with an error naming the construct.

Docs: [docs/](https://github.com/joeleaver/tsinter/tree/develop/docs/src/app)
