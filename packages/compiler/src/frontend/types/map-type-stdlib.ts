/* mapTypeInner's standard-library mappers (map-type.ts): lib interfaces with
 * runtime classes, then collections, RegExp and binary data. Provenance, not
 * the name: each rule asks isStdlibInterface or checks the declaring module. */
import { voidHeld } from "./void-slot.js";
import * as ts from "../ts7/adapter.js";
import {
  type IrType,
  ARRAYBUFFER_T,
  arrayOf,
  bytesOf,
  DYN,
  F64,
  isSupportedMapKey,
  isSupportedMapValue,
  isSupportedSetElem,
  JSVAL,
  mapOf,
  RUNTIME_EMITTER_CLASS,
  RUNTIME_ERROR_CLASSES,
  setOf,
  STRING,
  typeKey,
  VOID,
} from "../../ir/nodes.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";
import {
  ISLAND_AMBIENT_TYPES,
  isDeclaredInAmbientModule,
  isDeclaredInAmbientNamespace,
} from "./provenance.js";
import { mapType } from "./map-type.js";

/** Standard-library interfaces with a runtime-provided class or handle: the
 * Error hierarchy, Object/Function, events, readline, diagnostics channels,
 * AsyncLocalStorage, StringDecoder, WeakRef, Intl, the text codecs, and the
 * promise result records and ErrnoException. */
export function mapRuntimeClassType(
  ctx: TypeMapperCtx,
  checker: ts.TypeChecker,
  widened: ts.Type,
  flags: ts.TypeFlags,
  psym: ts.Symbol | undefined,
  isStdlibInterface: (name: string) => boolean,
): IrType | null | undefined {
  // The builtin Error classes: references to the LIB's Error/TypeError/
  // RangeError/SyntaxError interfaces map to the runtime-provided class
  // hierarchy (provenance, not the name — a user's own `class Error`
  // resolved through the class-instance branch (mapClassType), and a user
  // `interface Error` maps as a record). The '%'-prefixed IR names are the
  // RUNTIME_ERROR_CLASSES table's; the Lowerer registers the matching
  // ClassInfos eagerly, so every consumer of the class name finds them.
  for (const [irName, rec] of RUNTIME_ERROR_CLASSES) {
    if (isStdlibInterface(rec.lib)) return { kind: "object", className: irName };
  }
  // SEMANTICS.md S132: the `Function` constructor as a value (`const F =
  // Function`) is a dynamic FUNC whose call and construct throw Node's
  // --disallow-code-generation-from-strings EvalError.
  if (ctx.sharedDynamic === true && isStdlibInterface("FunctionConstructor")) return JSVAL;
  // Units U3 + U4: the Error constructor as a value (`const E = Error`) is
  // its dynamic value (lowering/objmodel/builtin-box.ts builtinBoxPosition). (Object's
  // stays unmapped: `Object.keys(...)` and kin lower statically.)
  if (ctx.sharedDynamic === true && isStdlibInterface("ErrorConstructor")) return JSVAL;
  // The lib's `Object` interface is a TOP type: tsc admits every
  // non-nullish value into an `Object` slot (`const x: Object = "s"`), so
  // it lowers like `unknown` (the dyn) — the same rule as `object` and
  // the empty object type, provenance-checked so a user's own `interface
  // Object` still maps as a record. Its Object.prototype member surface
  // (`x.toString()`) fences at each use site, never silently.
  if (isStdlibInterface("Object")) return DYN;
  // The lib's `Function` interface: tsc admits every callable, of any
  // signature, into a `Function` slot and gives back only `any` from a
  // call, so no static signature exists to keep. It is the dynamic value,
  // as `Object` is (provenance-checked; a user's own `interface Function`
  // maps as itself): typed functions entering box (one box per closure),
  // and calls, `.call`/`.apply`/`.bind`/`.name`/`.length` are the dynamic
  // function's own (docs/design/function-type.md).
  if (isStdlibInterface("Function")) return ctx.sharedDynamic === true ? JSVAL : DYN;
  // The lib's `ArrayLike<T>`: the dynamic value, so the caller's array,
  // typed array or string is shared as its live view (array-like.ts).
  if (ctx.sharedDynamic === true && isStdlibInterface("ArrayLike")) return JSVAL;
  // events.EventEmitter: the runtime-provided emitter base class (the
  // Error-hierarchy precedent — user subclasses resolved through the
  // class-instance branch, mapClassType). Both type layers declare it in the
  // "events" ambient module — the fallback as a class, @types/node as a
  // (generic) class plus a same-named interface — and @types/node's
  // NodeJS.EventEmitter interface (the structural surface net.Socket
  // et al. extend) is the same runtime value. Provenance-checked.
  if (
    psym?.name === "EventEmitter" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isClassDeclaration(d) || ts.isInterfaceDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        (isDeclaredInAmbientModule(d, "events") || isDeclaredInAmbientNamespace(d, "NodeJS")),
    )
  ) {
    return { kind: "object", className: RUNTIME_EMITTER_CLASS };
  }
  // readline.Interface: the interface value is an f64 handle into the
  // runtime's registry (the Timeout-id precedent). The NAME is generic,
  // so the provenance check adds the enclosing ambient module, like
  // net.Server (@types/node also declares Interface in
  // readline/promises — that one stays unmapped and fences).
  if (
    psym?.name === "Interface" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        isDeclaredInAmbientModule(d, "readline"),
    )
  ) {
    return F64;
  }
  // diagnostics_channel.Channel: the channel value is an f64 handle into
  // the runtime's channel registry (the readline.Interface precedent —
  // Node's channels are process-lived too, its WeakRef machinery aside).
  // Provenance: the name is specific enough that stdlib-file provenance
  // plus the ambient module suffices for both the fallback declarations
  // and @types/node's class Channel<StoreType, ContextType>.
  if (
    psym?.name === "Channel" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        isDeclaredInAmbientModule(d, "diagnostics_channel"),
    )
  ) {
    return F64;
  }
  // async_hooks.AsyncLocalStorage: the store value is an f64 handle into
  // the runtime's store id space (the Channel story — stores are
  // process-lived; contexts ride the fiber machinery).
  if (
    psym?.name === "AsyncLocalStorage" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        isDeclaredInAmbientModule(d, "async_hooks"),
    )
  ) {
    return F64;
  }
  // diagnostics_channel.TracingChannel: the same f64-handle story over the
  // runtime's tracing registry (five event channels per entry).
  if (
    psym?.name === "TracingChannel" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        isDeclaredInAmbientModule(d, "diagnostics_channel"),
    )
  ) {
    return F64;
  }
  // string_decoder.StringDecoder: the decoder value is a two-field record
  // — the CANONICAL encoding name (construction normalizes aliases; the
  // `.encoding` property reads it) and the f64 packing the pending
  // partial sequence (the %strdec helpers' state cell). Provenance-
  // checked like Stats; construction and the write/end methods are
  // special-cased in lowerNew / lowerStringDecoderMethodCall, so the
  // record shape never surfaces.
  if (
    psym?.name === "StringDecoder" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    return {
      kind: "record",
      shapeId: ctx.shapes.intern([
        { name: "%enc", type: STRING, internal: true },
        { name: "%pending", type: F64, internal: true },
      ]),
    };
  }
  // WeakRef<T> and FinalizationRegistry<T> (paperclip's client registry,
  // SEMANTICS.md S151): a WeakRef is a one-field record holding its
  // target STRONGLY (deref() always answers it: the WasmGC heap reports no
  // collection to the program, which the spec allows), a registry a
  // one-field record whose cleanup callbacks are never called (the
  // spec's own "may never be called").
  if (
    (psym?.name === "WeakRef" || psym?.name === "FinalizationRegistry") &&
    checker.declarationsOf(psym).some((d) => ts.isInterfaceDeclaration(d) && ctx.isStdlibFile(d.getSourceFile()))
  ) {
    const args = checker.getTypeArguments(widened as ts.TypeReference);
    if (args.length !== 1) return null;
    if (psym.name === "FinalizationRegistry") {
      return { kind: "record", shapeId: ctx.shapes.intern([{ name: "%finreg", type: F64, internal: true }]) };
    }
    let inner = mapType(args[0]!, ctx);
    // an `object`-typed target is the shared dynamic value: the field holds it as dyn
    if (inner?.kind === "jsval") inner = DYN;
    if (inner === null || (inner.kind !== "dyn" && !isSupportedSetElem(inner))) return null;
    return { kind: "record", shapeId: ctx.shapes.intern([{ name: "%weakref", type: inner, internal: true }]) };
  }
  // Intl.DateTimeFormat: a one-field record naming the formatter's
  // (locale, options) form. Construction admits only the forms with a
  // built-in formatting (lower-intl-dtf.ts); `format` is the one member.
  if (
    psym?.name === "DateTimeFormat" &&
    checker.declarationsOf(psym).some((d) => ts.isInterfaceDeclaration(d) && ctx.isStdlibFile(d.getSourceFile()))
  ) {
    return { kind: "record", shapeId: ctx.shapes.intern([{ name: "%dtf", type: STRING, internal: true }]) };
  }
  // TextEncoder / TextDecoder (the WHATWG utf-8 codecs @types/node
  // declares): a one-field record holding the encoding name ("utf-8", the
  // `.encoding` property). Construction admits only the default utf-8
  // codec (lowerNew), so the record needs no other state; encode/decode
  // calls are special-cased in lowerTextCodecCall.
  if (
    (psym?.name === "TextEncoder" || psym?.name === "TextDecoder") &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    // A decoder also carries its options (%opts: 0 the defaults, 3 for
    // `{ fatal: true, ignoreBOM: true }` — the one other combination
    // construction admits, checkTextCodecCtor).
    return {
      kind: "record",
      shapeId: ctx.shapes.intern(
        psym.name === "TextDecoder"
          ? [{ name: "%enc", type: STRING, internal: true }, { name: "%opts", type: F64, internal: true }]
          : [{ name: "%enc", type: STRING, internal: true }],
      ),
    };
  }
  // Promise.allSettled's elements (lib.es2020.promise): PromiseFulfilledResult<T>
  // is `{ status: "fulfilled", value: T }` and PromiseRejectedResult
  // `{ status: "rejected", reason: any }` — plain data records the
  // combinator builds fresh (Node's own objects carry exactly these two
  // keys, in this order). Their declarations live in the lib, which
  // recordProvenanceOk refuses, so they map here; the PromiseSettledResult
  // union of the two then maps as an ordinary union of records.
  if (
    (psym?.name === "PromiseFulfilledResult" || psym?.name === "PromiseRejectedResult") &&
    checker.declarationsOf(psym).some((d) => ts.isInterfaceDeclaration(d) && ctx.isStdlibFile(d.getSourceFile()))
  ) {
    const fulfilled = psym.name === "PromiseFulfilledResult";
    const prop = checker.getPropertiesOfType(widened).find((p) => p.name === (fulfilled ? "value" : "reason"));
    if (prop === undefined) return null;
    const mappedPt = mapType(checker.getTypeOfSymbol(prop), ctx);
    // `reason: any` holds the rejection reason as the checked-dynamic
    // value (records store dyn, never the island handle).
    const pt = !fulfilled && mappedPt?.kind === "jsval" ? DYN : mappedPt;
    // A value with no record-field representation (`void`, an unresolved
    // type parameter — the manual pMap shape's PromiseSettledResult<R>)
    // falls through to the HONEST SUBSET record { status } (mapLibResultType)
    // (SEMANTICS.md 46).
    if (pt !== null && pt.kind !== "void") {
      const fields = fulfilled
        ? [{ name: "status", type: STRING }, { name: "value", type: pt }]
        : [{ name: "reason", type: pt }, { name: "status", type: STRING }];
      return {
        kind: "record",
        shapeId: ctx.shapes.intern(fields, false, undefined, fulfilled ? ["status", "value"] : ["status", "reason"]),
      };
    }
  }
  // Promise.withResolvers's return type — `{ promise, resolve, reject }`
  // from the overrides declaration (or es2024's PromiseWithResolvers,
  // the same shape): a real data record, but its anonymous literal lives
  // in a declaration file, which recordProvenanceOk rightly refuses for
  // lib type worlds. Map it manually with the executor's own scriptc
  // field shapes (plain-value resolve — () => void for Promise<void> —
  // and the Error-pinned reject), so both the destructured and the
  // record-holding binding forms compile. User-declared literals with
  // these member names keep the ordinary record path (their declarations
  // are not in declaration files).
  if (
    flags & ts.TypeFlags.Object &&
    (psym ? checker.declarationsOf(psym).length : 0) > 0 &&
    (psym ? checker.declarationsOf(psym) : []).every((d) => d.getSourceFile().isDeclarationFile)
  ) {
    const props = checker.getPropertiesOfType(widened);
    if (
      props.length === 3 &&
      ["promise", "resolve", "reject"].every((n) => props.some((p) => p.name === n))
    ) {
      const promProp = props.find((p) => p.name === "promise")!;
      const promT = mapType(checker.getTypeOfSymbol(promProp), ctx);
      if (promT?.kind === "promise") {
        const inner = promT.inner;
        return {
          kind: "record",
          shapeId: ctx.shapes.intern(
            [
              { name: "promise", type: promT },
              {
                name: "reject",
                type: { kind: "func", params: [{ kind: "object", className: "%Error" }], ret: VOID },
              },
              {
                name: "resolve",
                type: { kind: "func", params: inner.kind === "void" ? [] : [inner], ret: VOID },
              },
            ],
            false,
            undefined,
            ["promise", "resolve", "reject"],
          ),
        };
      }
    }
  }
  // NodeJS.ErrnoException (@types/node): an Error with optional
  // code/errno/syscall/path members. The VALUE is a plain runtime error
  // (fs/exec throw sites stamp `code`), so the type maps to the %Error
  // root — `err as NodeJS.ErrnoException` from an Error-typed value is a
  // no-op cast, error-typed listener params accept it, and the `.code`
  // read has its own lowering (errno/syscall/path stay per-member fences).
  if (isStdlibInterface("ErrnoException")) return { kind: "object", className: "%Error" };
  return undefined;
}

/** child_process's exec errors, the fetch ambient slice, Map/Set, RegExp and its
 * results, timers, ArrayBuffer, the typed arrays and DataView. */
export function mapStdlibCollectionType(
  ctx: TypeMapperCtx,
  checker: ts.TypeChecker,
  widened: ts.Type,
  psym: ts.Symbol | undefined,
  isStdlibInterface: (name: string) => boolean,
): IrType | null | undefined {
  // child_process.ExecException and its ExecFileException alias (the exec
  // family's rejections): the %Error root, like ErrnoException. Their own
  // members (cmd, killed, code, signal, stdout, stderr) read off the
  // error's dynamic value (lowering/child-options/exec-error.ts,
  // lowerExecErrorMember).
  {
    const execSym = widened.getAliasSymbol() ?? psym;
    if (
      (execSym?.name === "ExecException" || execSym?.name === "ExecFileException") &&
      checker.declarationsOf(execSym).some(
        (d) =>
          (ts.isInterfaceDeclaration(d) || ts.isTypeAliasDeclaration(d)) &&
          ctx.isStdlibFile(d.getSourceFile()) &&
          isDeclaredInAmbientModule(d, "child_process"),
      )
    ) {
      return { kind: "object", className: "%Error" };
    }
  }
  // The fetch ambient slice (Response, RequestInit, AbortSignal): island-
  // backed ambient TYPES — the values behind them live in the embedded
  // engine (fetch's Response, AbortSignal.timeout's signal), so under
  // --dynamic they map to island handles exactly like npm-declared types,
  // and every operation on them rides the engine ops with validated exits
  // at typed boundaries. Provenance, not names: a user's own `interface
  // Response` maps as a record like any other. Without the flag they stay
  // unmapped; the use sites report the per-site requires-dynamic story
  // (the fetch/AbortSignal.timeout lowerings' SC2012, badType's naming
  // for a bare value of the type).
  // Interface OR class declarations (the shipped fallback declares
  // interfaces; @types/node's undici-types declares Response as a class).
  if (
    psym &&
    (ISLAND_AMBIENT_TYPES as readonly string[]).includes(psym.name) &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    return JSVAL;
  }
  // ReadonlyMap/ReadonlySet are the SAME runtime values as Map/Set — the
  // readonly-ness is a checker-only view (no mutating members on the
  // interface), so both map to the identical IR kinds and the read-side
  // method lowerings (.has/.get/.size/iteration) dispatch unchanged.
  const weakMap = isStdlibInterface("WeakMap");
  if (isStdlibInterface("Map") || isStdlibInterface("ReadonlyMap") || weakMap) {
    const args = checker.getTypeArguments(widened as ts.TypeReference);
    if (args.length !== 2) return null;
    // An `any`- or default-(`WeakKey`-)keyed weak table is an untyped `new
    // WeakMap()` (JavaScript's, or TypeScript's without type arguments) — the
    // opaque stand-in (classes/new-collections.ts), not a typed table.
    if (weakMap && ((args[0]!.flags & ts.TypeFlags.Any) !== 0 || checker.typeToString(args[0]!) === "WeakKey")) return null;
    const key = mapType(args[0]!, ctx);
    if (!key || !isSupportedMapKey(key)) return null;
    let value = voidHeld(ctx, mapType(args[1]!, ctx));
    // A value shared with dynamic code (the one-world jsval, WasmGC lanes):
    // the slot holds it as the dyn value — the same representation.
    const oneWorld = ctx.sharedDynamic === true && ctx.engine !== true;
    // (Not an `any`/`unknown` value type: an untyped Map keeps the
    // dynamic Map object, GH #183.)
    if (value?.kind === "jsval" && oneWorld && (args[1]!.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) === 0) value = DYN;
    if (!value || !isSupportedMapValue(value, oneWorld)) return null;
    // WeakMap (docs/design/object-keys.md): the same storage, a strong
    // table — nothing observes the difference but the printer.
    return weakMap ? { kind: "map", key, value, weak: true } : mapOf(key, value);
  }
  // Set<T>: Map's sibling — same provenance rule, elements fenced to Map's
  // KEY kinds (any value but a generator, SameValueZero). Anything else stays unmapped;
  // the `new Set` lowering names the offending element type specifically.
  const weakSet = isStdlibInterface("WeakSet");
  if (isStdlibInterface("Set") || isStdlibInterface("ReadonlySet") || weakSet) {
    const args = checker.getTypeArguments(widened as ts.TypeReference);
    if (args.length !== 1) return null;
    if (weakSet && ((args[0]!.flags & ts.TypeFlags.Any) !== 0 || checker.typeToString(args[0]!) === "WeakKey")) return null;
    const elem = voidHeld(ctx, mapType(args[0]!, ctx));
    if (!elem || !isSupportedSetElem(elem)) return null;
    return weakSet ? { kind: "set", elem, weak: true } : setOf(elem);
  }
  // RegExp: a reference to the lib RegExp interface — provenance, not the
  // name (a user's own `interface RegExp` maps as a record). Regex values
  // are literals interned as immortal statics; the kind is fenced out of
  // array elements, union arms, and Map keys/values above/below.
  if (isStdlibInterface("RegExp")) {
    return { kind: "regex" };
  }
  // Typed arrays: references to the lib's Uint8Array/Uint32Array/
  // Float32Array interfaces (provenance, not names). The es2022+ lib
  // declares them generic over the backing buffer (`Uint8Array<ArrayBuffer>`
  // in error text) — the type argument is irrelevant here: no views exist,
  // every value owns its storage. The other TypedArray flavors stay
  // unmapped (the record path's index-signature check rejects them).
  // RegExpMatchArray (s.match's result) IS a string[] here — the honest
  // slice: [whole match, ...captures] (a nonparticipating capture reads
  // "" — SEMANTICS.md). The `.index`/`.input`/`.groups` extras fence per
  // member like any other unlowered array property.
  if (isStdlibInterface("RegExpMatchArray")) return arrayOf(STRING);
  // TemplateStringsArray (a tag function's first parameter): a string[] —
  // the cooked spans the templateStrings site value carries. The `.raw`
  // extra fences per member like RegExpMatchArray's `.index`/`.input`.
  if (isStdlibInterface("TemplateStringsArray")) return arrayOf(STRING);
  // RegExpExecArray (matchAll's row type): the same honest slice.
  if (isStdlibInterface("RegExpExecArray")) return arrayOf(STRING);
  // RegExpStringIterator<RegExpExecArray> (matchAll's checker result): the
  // VALUE-position spelling of the eager drain — the intrinsic already
  // materializes string[][] (lazy vs eager is unobservable: strings are
  // immutable and the spec clones the regex at the call), so a stored
  // `const urlMatches = output.matchAll(re)` types as exactly that array.
  if (isStdlibInterface("RegExpStringIterator")) return arrayOf(arrayOf(STRING));
  // NodeJS.Timeout / the fallback `Timeout` interface (setTimeout's return)
  // maps to F64 — the numeric timer handle. The `.ref`/`.unref`/`.hasRef`
  // methods lower over that handle (loop-liveness bookkeeping); `Timeout |
  // null` becomes `number | null`, and clearTimeout/clearInterval take the
  // handle. Provenance-checked like the other named interfaces.
  if (isStdlibInterface("Timeout")) return F64;
  // NodeJS.Immediate / the fallback `Immediate` (setImmediate's return):
  // the same numeric-handle story over the check-phase queue — its own id
  // space, so clearTimeout of an Immediate no-ops like Node.
  if (isStdlibInterface("Immediate")) return F64;
  // ArrayBuffer (docs/design/arraybuffer.md): a value on the WasmGC lanes
  // (the one shared dynamic world's lanes); the C lanes keep the fence.
  if (isStdlibInterface("ArrayBuffer") && ctx.sharedDynamic === true) return ARRAYBUFFER_T;
  if (isStdlibInterface("Uint8Array")) return bytesOf("u8");
  if (isStdlibInterface("Uint32Array")) return bytesOf("u32");
  // Int32Array: the signed 32-bit kind (element reads sign-extend, writes
  // ToInt32-wrap) — the Atomics.wait sleep idiom constructs one over a
  // SharedArrayBuffer, and the i32 semantics hold for every other use.
  if (isStdlibInterface("Int32Array")) return bytesOf("i32");
  if (isStdlibInterface("Float32Array")) return bytesOf("f32");
  // Float64Array (census item 11): the WasmGC lanes only — the legacy C
  // runtime has no 8-byte element kind, so the C lanes keep the fence.
  if (isStdlibInterface("Float64Array") && ctx.sharedDynamic === true) return bytesOf("f64");
  // ArrayBufferView (WasmGC lanes; docs/design/arraybuffer.md): any view —
  // the union of the typed-array kinds (a DataView or Buffer rides the u8
  // arm). Reads through it are the members every view shares.
  if (isStdlibInterface("ArrayBufferView") && ctx.sharedDynamic === true) {
    const arms = [bytesOf("u8"), bytesOf("u32"), bytesOf("i32"), bytesOf("f32"), bytesOf("f64")];
    const sorted = arms.sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));
    return { kind: "union", unionId: ctx.unions.intern(sorted) };
  }
  // DataView: the ONE view kind — a u8 bytes value whose runtime
  // representation borrows (aliases) its owner's storage, so reads through
  // it see writes to the source exactly like JS. The checker keeps the
  // DataView and typed-array member surfaces apart; at the IR level both
  // are bytes<u8>.
  if (isStdlibInterface("DataView")) return bytesOf("u8");
  return undefined;
}
