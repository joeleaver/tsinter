/* Whether a finished module of the `wasm` lane may go out (GH #1399).
 *
 * A module that does not validate is a mistake of the emitter's, and no engine
 * loads it: the build refuses it by name, as the wasm-native lane does
 * (backend/wasm-native.ts translateForNativeRunner). But the module is built
 * for any engine and asked about here, on the one the compiler runs on, and
 * that one's "no" can be about itself. Then the module goes out:
 *
 *   - It has no WebAssembly (`node --jitless`), or lacks a feature the emitter
 *     uses (Node 20 has no WasmGC). It is asked about SAMPLE, a valid module
 *     that uses them, and has to take that one for its "no" to count.
 *   - It has a limit another engine does not have. V8 takes no array.new_fixed
 *     of more than 10000 operands and no br_table of more than 65520 labels;
 *     wasmtime 47 takes both. Only the text of V8's error tells a limit from a
 *     mistake. Most limits that wasmtime has too (10000 fields of a struct,
 *     1000 parameters) are worded the same way, so a module over one goes out
 *     as well, though neither loads it. Two are not, and are refused: 7654321
 *     bytes and 50000 locals of a function.
 *
 * The features the emitter uses: WasmGC with typed function references, bulk
 * memory, saturating conversions, and, in a module with the island engine, a
 * second memory. It uses no exception handling, tail calls, SIMD, threads or
 * string builtins, so nothing needs a compile option. Whoever has it emit an
 * instruction of a newer proposal adds one to SAMPLE. */

/** Node's own, which the project's libraries (no DOM) do not declare. */
const host = globalThis as unknown as {
  WebAssembly?: { validate(bytes: Uint8Array): boolean; Module: new (bytes: Uint8Array) => unknown };
};

const section = (id: number, ...content: number[]): number[] => [id, content.length, ...content];

/** One of each kind of thing the emitter writes that WebAssembly 1.0 lacks. */
const SAMPLE = new Uint8Array([
  ...[0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00],
  ...section(1, 3, // types
    0x5e, 0x77, 1, // 0: array of mutable i16
    0x4e, 2, // a rec group:
    0x50, 0, 0x5f, 1, 0x63, 0, 1, // 1: struct { (ref null 0) }, open
    0x4f, 1, 1, 0x5f, 2, 0x63, 0, 1, 0x7f, 1, // 2: final, extends 1 by an i32
    0x60, 0, 0), // 3: func () -> ()
  ...section(3, 1, 3), // function 0: type 3
  ...section(5, 2, 0, 0, 0, 0), // two memories
  ...section(9, 1, 3, 0, 1, 0), // function 0 may be a reference
  ...section(12, 1), // one data segment
  ...section(10, 1, 53, 0, // the function's body
    0x41, 0, 0x41, 0, 0xfb, 9, 0, 0, // array.new_data
    0xfb, 0, 1, 0xfb, 0x16, 2, 0x1a, // struct.new 1, ref.cast 2, drop
    0xd2, 0, 0x14, 3, // ref.func, call_ref
    0x02, 0x64, 1, 0xd0, 1, 0xd6, 0, 0x00, 0x0b, 0x1a, // br_on_non_null in a block with a (ref 1)
    0x44, 0, 0, 0, 0, 0, 0, 0, 0, 0xfc, 2, 0x1a, // i32.trunc_sat_f64_s
    0x41, 0, 0x41, 0, 0x41, 0, 0xfc, 10, 1, 0, // memory.copy between the two
    0x0b),
  ...section(11, 1, 1, 0), // the segment: passive, empty
]);

/** How V8 words a limit that is or may be its own (Node 22 to 26;
 * test/module-loads.test.ts). The words count only with no quote after them:
 * V8 puts a name of the program's (a function's, an export's) in quotes, so in
 * a name they have its closing quote after them, whatever the name is. */
const LIMIT = /(?:too large, maximum is|> max |internal limit|greater than allowed|exceeds maximum|exceeds engine)[^"']*$/;

/** Is this module one that no engine loads? */
export function neverLoads(bytes: Uint8Array): boolean {
  const engine = host.WebAssembly;
  if (engine === undefined || engine.validate(bytes) || !engine.validate(SAMPLE)) return false;
  try {
    new engine.Module(bytes);
    return false;
  } catch (e) {
    return !LIMIT.test(String((e as Error).message));
  }
}
