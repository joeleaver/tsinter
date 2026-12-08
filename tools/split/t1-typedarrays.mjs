#!/usr/bin/env node
/* Unit T1 (GH #409): backend/wasm/typedarrays.ts's BytesBuilder (one class
 * of ~6,850 lines) is split into parts under backend/wasm/typed/, the
 * partial-class pattern the Assembler split built (assembler/install-part.ts).
 *
 * A PURE MOVE of methods, run by tools/split/lib/method-move-unit.mjs with
 * BytesBuilder's host and `init` (its header lists the edits and
 * refusals). This is BytesBuilder's first unit, so it also:
 *   - takes `private` off the members that stay and off the constructor's
 *     parameter properties (a part reaches only public members);
 *     BytesBuilder is not exported from the package (src/index.ts does not
 *     re-export typedarrays.ts, and package.json exports only ".");
 *   - moves the module-level code the moved methods use, $bytes's field
 *     indices and emitNotUndefBits, verbatim into typed/bytes-fields.ts,
 *     which typedarrays.ts and the parts both import (no cycle: a part
 *     imports typedarrays.ts only as types);
 *   - installs the parts after the class, and lists them in
 *     wasm-install-part.test.ts with a check that a real BytesBuilder
 *     instance has no field hiding a part method.
 *
 * What stays in typedarrays.ts, and why: the header, BytesDeps and
 * BytesElem (the types callers and parts import), the fields and the
 * constructor (a part carries methods only), and the $bytes type's own
 * declaration: bufType, bufRefNN, bytesType, bytesFields, openForMarks,
 * withIntegrityLevel, levelField, bytesRef, and the intern cache (cached)
 * and element size (esize) every helper goes through. They are the class's
 * core, small, and what other files' comments point at.
 *
 * Comments elsewhere that name typedarrays.ts for a moved method are
 * repointed to its part (REPOINTS), and dvSetFloatHelper's note on
 * emitBin, which moved to assembler/ops/binary.ts in unit E6, now says so.
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/t1-typedarrays.mjs
 * On a tree where it has already run it does nothing. */
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";

const HOST = {
  src: join(WASM, "typedarrays.ts"),
  out: join(WASM, "typed"),
  className: "BytesBuilder",
  listStart: "  const bytesParts: [string, object][] = [\n",
};

/* Part (path under typed/, no extension) → its header comment, its
 * export, and the BytesBuilder methods it holds. */
const PARTS = {
  element: {
    header:
      "BytesBuilder part: element access. The index checks and the byte-size\n" +
      " * guard (SEMANTICS.md S034), an element's widening read and\n" +
      " * coercing write over the byte storage, and the length, byteOffset,\n" +
      " * byteLength, get and set helpers.",
    exportName: "bytesElementPart",
    methods: [
      "widenLocals", "emitByteSizeGuard", "emitIndexCheck", "emitRelIndex", "emitWidenElem", "emitScatterElem",
      "emitScatterWord", "length", "byteOffset", "byteLength", "get", "setElem",
    ],
  },
  "array-buffer": {
    header:
      "BytesBuilder part: ArrayBuffer (docs/design/arraybuffer.md): a whole\n" +
      " * storage array as a value, its views, byteLength and slice, and\n" +
      " * Buffer.from(arrayBuffer).",
    exportName: "bytesArrayBufferPart",
    methods: [
      "abRef", "abNewHelper", "abOfViewHelper", "abAsViewHelper", "abByteLengthHelper", "abSliceHelper", "throwRange",
      "abViewHelper", "abBufferFromHelper",
    ],
  },
  construct: {
    header:
      "BytesBuilder part: construction and copies. A typed array from a\n" +
      " * length or an array literal, slice and subarray, set from a typed\n" +
      " * array or a number[], and the copy out to a number[].",
    exportName: "bytesConstructPart",
    methods: ["newLen", "fromArrLit", "sliceHelper", "subarrayHelper", "setFromHelper", "setFromArrayHelper", "toArrayHelper"],
  },
  "array-methods": {
    header:
      "BytesBuilder part: the TypedArray.prototype methods join, with,\n" +
      " * toReversed and fill, and Buffer equals.",
    exportName: "bytesArrayMethodsPart",
    methods: ["joinHelper", "withHelper", "toReversedHelper", "fillElemHelper", "equalsHelper"],
  },
  errors: {
    header:
      "BytesBuilder part: Node's ERR_OUT_OF_RANGE \"Received\" rendering of a\n" +
      " * number, and the Buffer bounds error built from it.",
    exportName: "bytesErrorsPart",
    methods: ["numReceivedHelper", "boundsErrorHelper"],
  },
  "buffer-int": {
    header:
      "BytesBuilder part: Buffer's fixed-width integer reads and writes\n" +
      " * (readUInt8 … writeInt32BE), and swap16/32/64.",
    exportName: "bytesBufferIntPart",
    methods: ["emitAssembleI32", "emitScatterI32", "parseIntNumKind", "readNumHelper", "writeNumHelper", "swapHelper"],
  },
  "buffer-float": {
    header:
      "BytesBuilder part: Buffer's float and double reads and writes\n" +
      " * (readFloatLE … writeDoubleBE; SEMANTICS.md S036's passthrough).",
    exportName: "bytesBufferFloatPart",
    methods: ["parseFloatNumKind", "emitAssembleI64", "emitScatterI64", "readNumFloatHelper", "writeNumFloatHelper"],
  },
  "buffer-var": {
    header:
      "BytesBuilder part: Buffer's variable-width integer reads and writes\n" +
      " * (readUIntLE/BE, readIntLE/BE, writeUIntLE/BE, writeIntLE/BE) and\n" +
      " * their byteLength error.",
    exportName: "bytesBufferVarPart",
    methods: [
      "parseVarNumKind", "byteLengthErrorHelper", "emitAssembleI64Runtime", "emitScatterI64Runtime", "readNumVarHelper",
      "writeNumVarHelper",
    ],
  },
  "buffer-search": {
    header: "BytesBuilder part: Buffer indexOf, lastIndexOf and includes, for a\n * Buffer, string or number needle.",
    exportName: "bytesBufferSearchPart",
    methods: ["indexOfHelper", "indexOfNumHelper"],
  },
  "buffer-fill": {
    header:
      "BytesBuilder part: Node's validateOffset ladder (ERR_OUT_OF_RANGE),\n" +
      " * and Buffer fill with a Buffer, number or string.",
    exportName: "bytesBufferFillPart",
    methods: ["validateOffHelper", "fillCoreHelper", "fillHelper", "fillNumHelper", "fillStrHelper"],
  },
  "buffer-compare-copy": {
    header: "BytesBuilder part: Buffer compare and copy, with their offset\n * arguments' floor-or-zero coercion.",
    exportName: "bytesBufferCompareCopyPart",
    methods: ["compareBufHelper", "emitFloorOrZero", "copyHelper"],
  },
  encoding: {
    header:
      "BytesBuilder part: the encoding surface's shared pieces. String\n" +
      " * references, hex and base64 digit values, the scratch-then-shrink\n" +
      " * results, and TextDecoder's decode.",
    exportName: "bytesEncodingPart",
    methods: [
      "strRefN", "strBufRefNN", "emitHexDigit", "emitHexVal", "emitB64Val", "emitBytesFromScratch", "emitStrFromScratch",
      "textDecodeHelper",
    ],
  },
  "to-string": {
    header: "BytesBuilder part: Buffer toString, one decoder per canonical\n * encoding.",
    exportName: "bytesToStringPart",
    methods: ["toStrHelper"],
  },
  "from-string": {
    header: "BytesBuilder part: Buffer.from(string, encoding), one encoder per\n * canonical encoding.",
    exportName: "bytesFromStringPart",
    methods: ["fromStrHelper"],
  },
  "write-string": {
    header:
      "BytesBuilder part: Buffer write(string), Buffer.byteLength(string),\n" +
      " * Buffer.isEncoding, and toString over a byte range.",
    exportName: "bytesWriteStringPart",
    methods: ["emitUtf8WriteBackoff", "writeStrHelper", "byteLenStrHelper", "emitCiEqLit", "isEncodingHelper", "toStrRangeHelper"],
  },
  concat: {
    header: "BytesBuilder part: Buffer.concat, with and without its total length.",
    exportName: "bytesConcatPart",
    methods: ["bytesVecRef", "bytesVecBufRefNN", "concatLenHelper", "concatHelper"],
  },
  "data-view": {
    header:
      "BytesBuilder part: DataView. Its construction, offset checks and\n" +
      " * bounds error, and its integer, float and BigInt getters and setters.",
    exportName: "bytesDataViewPart",
    methods: [
      "dvBoundsErrorHelper", "emitDvOffsetCheck", "parseDvIntMethod", "dvGetIntHelper", "dvSetIntHelper", "dvGetFloatHelper",
      "dvSetFloatHelper", "dvGetBigHelper", "dataViewNewHelper",
    ],
  },
};

const INIT = {
  shared: {
    module: "bytes-fields",
    header:
      "$bytes's field indices, and the quieting of the f64 slot's undefined\n" +
      " * pattern on a double read: what typedarrays.ts's BytesBuilder and its\n" +
      " * parts (typed/) share.",
    names: ["STORAGE", "OFF", "BLEN", "BYTES_LEVEL", "emitNotUndefBits"],
  },
  installComment: "/* BytesBuilder's methods that live in part files (typed/, assembler/install-part.ts). */",
  testImports: [
    'import { BytesBuilder, type BytesDeps } from "../src/backend/wasm/typedarrays.js";',
    'import { ModuleBuilder } from "../src/backend/wasm/module.js";',
  ],
  testBlock: `describe("the BytesBuilder's parts", () => {
  const bytesParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts typedarrays.ts installs", () => {
    const listed = bytesParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(BytesBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on BytesBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of bytesParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(BytesBuilder.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a BytesBuilder instance has no own property named like a method installPart put on its prototype", () => {
    const deps = {} as BytesDeps; // the constructor only stores it
    const bytes = new BytesBuilder(new ModuleBuilder(), deps);
    const names = installedPartMethods(BytesBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(bytes, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(bytes, "fns")).toBe(true);
  });
});
`,
};

/* Text that names typedarrays.ts for a moved method (or the moved field
 * indices): [file, exact text, replacement]. */
const T = "packages/compiler/src/backend/wasm/typed";
const W = "packages/compiler/src/backend/wasm";
const REPOINTS = [
  // typedarrays.ts ends within the 750-line ceiling, so it leaves the list
  // of files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/typedarrays.ts",\n', ""],
  // The class's own header and the moved code.
  [
    `${W}/typedarrays.ts`,
    " * fillNum, fillStr, copy and writeStr are all wired below, sharing Node's\n" +
      " * ERR_OUT_OF_RANGE validateOffset ladder (%w.bytes.validateOff, declared\n" +
      " * ~line 2286, called from fillCore, compareBuf, copy, and writeStr's own",
    " * fillNum, fillStr, copy and writeStr are all wired in the typed/ parts,\n" +
      " * sharing Node's ERR_OUT_OF_RANGE validateOffset ladder (%w.bytes.validateOff,\n" +
      " * typed/buffer-fill.ts, called from fillCore, compareBuf, copy, and writeStr's own",
  ],
  [
    `${T}/bytes-fields.ts`,
    "// $bytes struct field indices (private to this file — callers never need\n// the raw layout; every access goes through a named helper below).",
    "// $bytes struct field indices (private to BytesBuilder and its parts —\n// callers never need the raw layout; every access goes through a named helper).",
  ],
  [
    `${T}/data-view.ts`,
    "(SEMANTICS.md S036 — the fold boundary lives in emitter.ts's emitBin,",
    "(SEMANTICS.md S036 — the fold boundary lives in assembler/ops/binary.ts's emitBin,",
  ],
  // Other sources.
  [
    `${W}/typedarrays-set-array.ts`,
    " * a number[] the frontend builds). The sibling of typedarrays.ts's\n * setFromHelper,",
    " * a number[] the frontend builds). The sibling of typed/construct.ts's\n * setFromHelper,",
  ],
  [
    `${W}/fs-ladders.ts`,
    "/** `%w.bytes.isEncoding(str) -> i32` (typedarrays.ts, Buffer.isEncoding). */",
    "/** `%w.bytes.isEncoding(str) -> i32` (typed/write-string.ts, Buffer.isEncoding). */",
  ],
  [
    `${W}/fs-ladders.ts`,
    "   * \"Received\" rendering, underscore grouping included (typedarrays.ts,",
    "   * \"Received\" rendering, underscore grouping included (typed/errors.ts,",
  ],
  [
    `${W}/fs-ladders.ts`,
    "/** typedarrays.ts's `.length` accessor (readChk's buffer-bound check). */",
    "/** typed/element.ts's `.length` accessor (readChk's buffer-bound check). */",
  ],
  [`${W}/dyn-typed.ts`, " *     typedarrays.ts's element write; one out of range,", " *     typed/element.ts's element write; one out of range,"],
  [`${W}/dyn-typed.ts`, "-> ()` typedarrays.ts setElem. */", "-> ()` typed/element.ts setElem. */"],
  [`${W}/dyn-typed.ts`, " * (typedarrays.ts's write: fround, ToUint32, ToInt32)", " * (typed/element.ts's write: fround, ToUint32, ToInt32)"],
  [`${W}/stream.ts`, " * typedarrays.ts's fromStrHelper). Any other", " * typed/from-string.ts's fromStrHelper). Any other"],
  [
    `${W}/stream.ts`,
    "   * the SAME representation typedarrays.ts's own slice/concat helpers",
    "   * the SAME representation BytesBuilder's own slice/concat helpers (typed/)",
  ],
  [
    `${W}/stream.ts`,
    "   * field 1 off (i32 bytes), field 2 len (i32 elements); typedarrays.ts's\n   * own private layout,",
    "   * field 1 off (i32 bytes), field 2 len (i32 elements); typed/bytes-fields.ts's\n   * own private layout,",
  ],
  [`${W}/stream.ts`, "   * decode (typedarrays.ts's `toStrHelper`,", "   * decode (typed/to-string.ts's `toStrHelper`,"],
  [`${W}/stream.ts`, "   * index (typedarrays.ts's `fromStrHelper`,", "   * index (typed/from-string.ts's `fromStrHelper`,"],
  [
    `${W}/stream.ts`,
    "// $bytes's field indices (typedarrays.ts's own private layout, mirrored",
    "// $bytes's field indices (typed/bytes-fields.ts's own private layout, mirrored",
  ],
  [
    `${W}/stream.ts`,
    "   * PRIMITIVES themselves (typedarrays.ts's `toStrHelper('utf8')` /\n   * `fromStrHelper('utf8')`",
    "   * PRIMITIVES themselves (typed/to-string.ts's `toStrHelper('utf8')` /\n   * typed/from-string.ts's `fromStrHelper('utf8')`",
  ],
  [`${W}/strdec.ts`, "/* $bytes field indices (typedarrays.ts's layout). */", "/* $bytes field indices (typed/bytes-fields.ts's layout). */"],
  [`${W}/typed-equals.ts`, " * below 2^31 (typedarrays.ts's emitByteSizeGuard,", " * below 2^31 (typed/element.ts's emitByteSizeGuard,"],
  [`${W}/assembler/library/memory.ts`, "    // allocation cap (SEMANTICS.md S034, typedarrays.ts's\n", "    // allocation cap (SEMANTICS.md S034, typed/element.ts's\n"],
  [
    `${W}/arrays.ts`,
    "   * SAME emitSetCellError route typedarrays.ts's BytesBuilder.withHelper",
    "   * SAME emitSetCellError route typed/array-methods.ts's BytesBuilder.withHelper",
  ],
  [
    `${W}/arrays.ts`,
    "   * typedarrays.ts's BytesBuilder.withHelper already uses for",
    "   * typed/array-methods.ts's BytesBuilder.withHelper already uses for",
  ],
  [
    `${W}/emitter.ts`,
    "      // the SAME emitSetCellError route typedarrays.ts's BytesBuilder\n",
    "      // the SAME emitSetCellError route typed/array-methods.ts's BytesBuilder\n",
  ],
  [
    `${W}/assembler/ops/array.ts`,
    "       * through the SAME deps.throwError route typedarrays.ts's bytes\n",
    "       * through the SAME deps.throwError route typed/array-methods.ts's bytes\n",
  ],
  [`${W}/inspect.ts`, "   * local D — typedarrays.ts's own `emitHexDigit`,", "   * local D — typed/encoding.ts's own `emitHexDigit`,"],
  [
    `${W}/emitter.ts`,
    "           * elem-templated (typedarrays.ts's dataViewNewHelper doc\n",
    "           * elem-templated (typed/data-view.ts's dataViewNewHelper doc\n",
  ],
  [
    `${W}/emitter.ts`,
    "      /* Typed-array / Buffer construction (typedarrays.ts) — the four\n",
    "      /* Typed-array / Buffer construction (typed/construct.ts) — the four\n",
  ],
  [
    `${W}/emitter.ts`,
    "      /* Typed-array / Buffer method or property surface (typedarrays.ts).\n",
    "      /* Typed-array / Buffer method or property surface (typed/).\n",
  ],
  [
    `${W}/uri.ts`,
    " * typedarrays.ts's existing bridges, which are both lenient (%w.bytes.",
    " * typed/'s existing bridges, which are both lenient (%w.bytes.",
  ],
  [`${W}/uri.ts`, "   * into one astral code point exactly like typedarrays.ts's fromStr\n", "   * into one astral code point exactly like typed/from-string.ts's fromStr\n"],
  [`${W}/uri.ts`, "   * percentEncode above and shaped like typedarrays.ts's toStrHelper\n", "   * percentEncode above and shaped like typed/to-string.ts's toStrHelper\n"],
  [
    `${W}/strings.ts`,
    "  /** INC-25 P5's fromCharCodeBytes: typedarrays.ts's own (bytes, f64\n",
    "  /** INC-25 P5's fromCharCodeBytes: typed/element.ts's own (bytes, f64\n",
  ],
  [`${W}/dyn.ts`, "   * Increment 23 P2a's `deepEqDyn`'s own BYTES arm (typedarrays.ts's\n", "   * Increment 23 P2a's `deepEqDyn`'s own BYTES arm (typed/array-methods.ts's\n"],
  [`${W}/dyn.ts`, "   * `get(elem)` is typedarrays.ts's `(bytes, f64 index) -> f64` element\n", "   * `get(elem)` is typed/element.ts's `(bytes, f64 index) -> f64` element\n"],
  [`${W}/dyn.ts`, "    /** typedarrays.ts's `(bytes, f64 index, f64 value) -> ()` element write\n", "    /** typed/element.ts's `(bytes, f64 index, f64 value) -> ()` element write\n"],
  [`${W}/dyn.ts`, "   * array from a dynamic value: the typedarrays.ts element operations the\n", "   * array from a dynamic value: the typed/element.ts element operations the\n"],
  [
    `${W}/assembler/libcall-node/buffer.ts`,
    " * (typedarrays.ts's encoding surface) and the checked-dynamic argument\n",
    " * (typed/'s encoding surface) and the checked-dynamic argument\n",
  ],
  [
    `${W}/assembler/libcall-node/buffer.ts`,
    "  /** The Buffer static libCalls (typedarrays.ts's encoding surface,\n",
    "  /** The Buffer static libCalls (typed/'s encoding surface,\n",
  ],
  // E5's codemod wrote the part header above; its text says the same.
  [
    "tools/split/e5-emitter-libcall-node.mjs",
    '      " * (typedarrays.ts\'s encoding surface) and the checked-dynamic argument\\n" +\n',
    '      " * (typed/\'s encoding surface) and the checked-dynamic argument\\n" +\n',
  ],
  // Tests and docs.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * shadow a member. Plus the Assembler's own parts, as emitter.ts installs\n * them, and a real Assembler instance, whose fields must not hide them. */",
    " * shadow a member. Plus the Assembler's own parts, as emitter.ts installs\n * them, and a real Assembler instance, whose fields must not hide them;\n" +
      " * and the same for BytesBuilder (typedarrays.ts, parts under typed/). */",
  ],
  [
    "packages/compiler/test/wasm-emitter.test.ts",
    "  // sweep force-emits every typedarrays.ts helper across every elem kind\n",
    "  // sweep force-emits every BytesBuilder helper across every elem kind\n",
  ],
  [
    "packages/compiler/test/wasm-bytes-validate.test.ts",
    "/* The typedarrays.ts (BytesBuilder) helper surface, force-emitted directly\n",
    "/* The BytesBuilder (typedarrays.ts, typed/) helper surface, force-emitted directly\n",
  ],
  [
    "tests/harness/wasm-differential.test.ts",
    "  // (typedarrays.ts's toStrHelper/fromStrHelper — hex, base64, base64url,\n",
    "  // (typed/to-string.ts's toStrHelper, typed/from-string.ts's fromStrHelper — hex, base64, base64url,\n",
  ],
  [
    "tests/harness/wasm-differential.test.ts",
    "  // already covered by typedarrays.ts's existing fromStrHelper for all\n",
    "  // already covered by typed/from-string.ts's existing fromStrHelper for all\n",
  ],
  [
    "SEMANTICS.md",
    "of `typedarrays.ts` already assumes (index checks, `array.copy` lengths,\n",
    "of `typedarrays.ts` and its parts (`typed/`) already assumes (index checks, `array.copy` lengths,\n",
  ],
  [
    "SEMANTICS.md",
    "The guard is ONE private helper, `BytesBuilder.emitByteSizeGuard` in\n`typedarrays.ts`, whose",
    "The guard is ONE private helper, `BytesBuilder.emitByteSizeGuard` in\n`typed/element.ts`, whose",
  ],
  [
    "SEMANTICS.md",
    "miscompile). It is not a claim that every `arrayNewDefault` call site in\n`typedarrays.ts` is covered;",
    "miscompile). It is not a claim that every `arrayNewDefault` call site in\nBytesBuilder (`typed/`) is covered;",
  ],
  [
    "SEMANTICS.md",
    "(`typedarrays.ts`'s `writeNumFloatHelper`) are a plain bit-exact\n",
    "(`typed/buffer-float.ts`'s `writeNumFloatHelper`) are a plain bit-exact\n",
  ],
  [
    "docs/design/wasm-library-mode.md",
    "| `typedarrays.ts` | 30 | typed-array copies, fills and searches |\n",
    "| `typedarrays.ts` and `typed/` | 30 | typed-array copies, fills and searches |\n",
  ],
  [
    "AGENTS.md",
    "header shows the pattern) puts on the prototype. Members are public (a part\n" +
      "is outside the class body); the class is not exported from the package.\n",
    "header shows the pattern) puts on the prototype. Members are public (a part\n" +
      "is outside the class body); the class is not exported from the package.\n" +
      "`BytesBuilder` (`backend/wasm/typedarrays.ts`, parts under `backend/wasm/typed/`)\n" +
      "is split the same way.\n",
  ],
];

runMethodMoveUnit({ tag: "t1", host: HOST, init: INIT, parts: PARTS, repoints: REPOINTS });
