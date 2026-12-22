/* Stream construction (`new Readable({ ... })`, the OPTIONS-OBJECT form):
 * following the options argument to its literal (followOptionsArg), the
 * static option walk (parseStreamOptions), the checked-dynamic options
 * value (dynOptionsValue), and lowerStreamNew. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { dynFallbackType } from "../binding-types.js";
import { nodeThrowExpr } from "../lower-errors.js";
import type { ClassInfo } from "../classes/class-info.js";
import { locOf } from "../../program.js";
import { bufEncoding, knownBufEncoding } from "../containers/buf-encoding.js";
import { argGuard, foldedArgGuard, type ArgGuard } from "../exprs/literal-arg.js";
import { asDynOperand } from "../exprs/unary.js";
import { BOOL, F64, IrExpr, IrLibFn, IrStmt, IrType, RUNTIME_STREAM_CLASSES, SrcLoc, VOID, funcOf } from "../../../ir/nodes.js";
import { lowerStreamCallback, cbTuples, lowerStreamCallbackValue } from "./callbacks.js";
import { heldNumber, heldOption, heldSwitch } from "./held-options.js";
import { OptionOrder } from "./option-order.js";
import { streamCtorShape, strLit, boolLit, f64Lit } from "./shared.js";

/* ── construction ─────────────────────────────────────────────────────── */

interface StreamOptions {
  hwmR: IrExpr;
  hwmW: IrExpr;
  autoDestroy: IrExpr;
  emitClose: IrExpr;
  allowHalfOpen: IrExpr;
  /** Duplex side toggles ({ readable: false } drops the readable half) —
   * compile-time literals only. */
  readableSide: boolean;
  writableSide: boolean;
  /** The readable-side `encoding` option (canonical name, literal-only):
   * lowered as a setEncoding immediately after construction (Node's
   * ReadableState builds the decoder up front; the buffer is empty at
   * that point, so the two are equivalent). */
  encoding: string | null;
  /** A Readable's valid non-utf8 `defaultEncoding` (canonical): applied
   * as a follow-up readable.pushEncoding — push(string) decodes through
   * it (Node's Buffer.from(chunk, state.defaultEncoding)). */
  pushEncoding: string | null;
  /** Present callbacks in canonical order with their flag bits. */
  flags: number;
  cbs: IrExpr[];
  /** What the state constructors look at, `defaultEncoding` first. */
  checks: { defaultEncoding: EncodingCheck; encoding: EncodingCheck };
  /** The options' evaluation, in source order. */
  order: OptionOrder;
  /** The options were followed through a `const`: its initializer, not the
   * construction, evaluated them. */
  viaBinding: boolean;
}

/** An encoding option as the state constructors validate it. */
interface EncodingCheck {
  /** An unproven one (SEMANTICS.md S162 item 8): evaluated at its place in
   * the literal, checked before the construction. */
  guard: ArgGuard | null;
  /** A LITERAL spelling Node does not know: the construction lowers to
   * Node's runtime ERR_UNKNOWN_ENCODING TypeError. */
  unknown: string | null;
}

/** The program's property-mutated symbols (`opts.read = f`, `opts["x"]
 * op= v`, `delete opts.y`): a const-initialized options record whose
 * symbol appears here cannot be followed to its literal — the runtime
 * record and the compile-time walk would split-brain. Built once, lazily
 * (the emitterEvents pre-pass precedent); the scan is diagnostic-free. */
function propMutatedSymbols(L: Lowerer): Set<ts.Symbol> {
  const holder = L as unknown as { streamPropMutatedSyms?: Set<ts.Symbol> };
  if (holder.streamPropMutatedSyms) return holder.streamPropMutatedSyms;
  const set = new Set<ts.Symbol>();
  const noteBase = (target: ts.Expression): void => {
    let base = target;
    while (ts.isPropertyAccessExpression(base) || ts.isElementAccessExpression(base)) {
      base = base.expression;
    }
    if (!ts.isIdentifier(base)) return;
    try {
      const sym = L.resolveValueSymbol(base);
      if (sym) set.add(sym);
    } catch {
      /* not a candidate */
    }
  };
  for (const sf of L.program.getSourceFiles()) {
    if (sf.isDeclarationFile) continue;
    const walk = (node: ts.Node): void => {
      ts.forEachChild(node, walk);
      if (ts.isBinaryExpression(node)
        && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment
        && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
        && (ts.isPropertyAccessExpression(node.left) || ts.isElementAccessExpression(node.left))) {
        noteBase(node.left);
      } else if (ts.isDeleteExpression(node)) {
        noteBase(node.expression);
      }
    };
    walk(sf);
  }
  holder.streamPropMutatedSyms = set;
  return set;
}

/** Follows a non-literal options argument to its compile-time object
 * literal: a chain of const-declared, initialized variables ending at an
 * object literal (`const opts = { read() {} }; new Readable(opts)`).
 * Lowering the SAME literal at every construction site is sound for
 * scoping — the declaration's scope is an ancestor of every use site, so
 * each identifier in a callback body resolves to the identical binding
 * and captures it the ordinary way — and sound for identity because a
 * followed symbol is checked against the program's property mutations
 * (propMutatedSymbols). Returns the argument unchanged when the chain
 * breaks; `undefined`/null arguments answer null (Node's `if (options)`
 * guard — all defaults). `holders` collects the bindings followed, the
 * argument's own first. */
function followOptionsArg(L: Lowerer, arg: ts.Expression | undefined, holders: ts.Expression[] = []): ts.Expression | null | undefined {
  let node: ts.Expression | undefined = arg;
  for (let hops = 0; node !== undefined && hops < 16; hops++) {
    if (ts.isObjectLiteralExpression(node)) return node;
    if (ts.isParenthesizedExpression(node)) {
      node = node.expression;
      continue;
    }
    if (node.kind === ts.SyntaxKind.NullKeyword) return null;
    if (!ts.isIdentifier(node)) return node;
    if (node.text === "undefined") return null;
    let sym: ts.Symbol | null;
    try {
      sym = L.resolveValueSymbol(node);
    } catch {
      return node;
    }
    const decl = sym ? L.checker.valueDeclarationOf(sym) : undefined;
    if (!sym || !decl || !ts.isVariableDeclaration(decl) || decl.initializer === undefined) return node;
    if ((ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const) === 0) return node;
    if (propMutatedSymbols(L).has(sym)) return node;
    holders.push(node);
    node = decl.initializer;
  }
  return node;
}

/** A checked-dynamic options VALUE (the JS lane's `super(options)`
 * forwarding a constructor parameter, `new Readable(dynVar)`): the
 * record's shape is runtime data, so the option walk runs in the runtime
 * (the `.newDyn`/`.initDyn` twins) with Node's own reading rules. Null
 * when the argument is not dyn-flavored (the static walk owns it). */
export function dynOptionsValue(L: Lowerer, arg: ts.Expression): IrExpr | null {
  const followed = followOptionsArg(L, arg);
  if (followed === null || followed === undefined || ts.isObjectLiteralExpression(followed)) return null;
  let t: IrType | null;
  try {
    const ct = L.typeOf(followed);
    t = L.mapTypeOf(ct) ?? dynFallbackType(L, followed, ct);
  } catch {
    return null;
  }
  if (t?.kind !== "dyn" && !(L.sharedDynamic && t?.kind === "jsval")) return null;
  const v = asDynOperand(L.lowerExpr(followed));
  return v.type.kind === "dyn" ? v : null;
}

/** Parses the options object literal of a stream constructor. `which`
 * names the callbacks this class accepts, in canonical flag order. */
function parseStreamOptions(
  L: Lowerer,
  ctorName: string,
  arg: ts.Expression | undefined,
  thisType: IrType,
  accepted: readonly string[],
  loc: SrcLoc,
  /** Subclass construction: the wrapper closure for an overridden
   * underscore method, consulted for callbacks the options did not
   * provide (an options callback shadows the method, Node's instance-
   * property rule). */
  fallbackCb?: (name: string) => IrExpr | null,
): StreamOptions {
  const out: StreamOptions = {
    hwmR: f64Lit(-1, loc),
    hwmW: f64Lit(-1, loc),
    autoDestroy: boolLit(true, loc),
    emitClose: boolLit(true, loc),
    allowHalfOpen: boolLit(true, loc),
    readableSide: true,
    writableSide: true,
    encoding: null,
    pushEncoding: null,
    flags: 0,
    cbs: [],
    checks: { defaultEncoding: { guard: null, unknown: null }, encoding: { guard: null, unknown: null } },
    order: new OptionOrder(),
    viaBinding: false,
  };
  // The bindings the options were followed through: their initializers
  // already ran, so an option is read off them, never evaluated again.
  const holders: ts.Expression[] = [];
  const followed = followOptionsArg(L, arg, holders);
  out.viaBinding = holders.length > 0;
  const optsLit = followed === null ? undefined : followed;
  if (optsLit !== undefined && !ts.isObjectLiteralExpression(optsLit)) {
    L.noLowering(
      `new ${ctorName} with a non-literal options argument`,
      optsLit,
      "the options must be an object literal, inline or through const-initialized bindings (the callbacks lower as compile-time closures)",
    );
  }
  const tuples = cbTuples(L);
  const present = new Map<string, IrExpr>();
  const seen = (e: IrExpr): IrExpr => out.order.value(e);
  /** The option's value, `again` where it is evaluated here. */
  const held = (name: string, value: ts.Expression, again: IrExpr): IrExpr =>
    (out.viaBinding ? heldOption(L, holders, name, value, again) : again);
  const number = (name: string, value: ts.Expression): IrExpr => {
    const again = L.lowerExprExpecting(value, F64);
    const e = held(name, value, again);
    return seen(e === again ? e : heldNumber(L, e, value));
  };
  const toggle = (name: string, value: ts.Expression): IrExpr => {
    const again = L.lowerExprExpecting(value, BOOL);
    const e = held(name, value, again);
    return seen(e === again ? e : heldSwitch(L, e));
  };
  /** How an encoding's guard reads a held value (FoldedGuardRules). */
  const readHeld = (name: string, value: ts.Expression): (() => IrExpr) | undefined =>
    (out.viaBinding ? () => held(name, value, L.lowerExpr(value)) : undefined);
  for (const prop of optsLit?.properties ?? []) {
    const propName = ts.isSpreadAssignment(prop) ? undefined : prop.name;
    const name =
      propName && ts.isIdentifier(propName)
        ? propName.text
        : propName && ts.isStringLiteral(propName)
          ? propName.text
          : null;
    if (name === null) {
      L.unsupported("SC1090", prop, `computed or spread members in ${ctorName} options`);
    }
    // Callback members: shorthand methods and function-valued properties.
    if (accepted.includes(name)) {
      let fnNode: ts.MethodDeclaration | ts.FunctionExpression | ts.ArrowFunction | null = null;
      if (ts.isMethodDeclaration(prop)) fnNode = prop;
      else if (
        ts.isPropertyAssignment(prop) &&
        (ts.isFunctionExpression(prop.initializer) || ts.isArrowFunction(prop.initializer))
      ) {
        fnNode = prop.initializer;
      }
      if (!fnNode) {
        // A callback VALUE (`read: common.mustCall(fn)`, `{ write:
        // myWrite }`, shorthand `{ read }`): adapt through the checked-
        // dynamic function boundary (the dyn-listener precedent).
        const valueNode = ts.isPropertyAssignment(prop)
          ? prop.initializer
          : ts.isShorthandPropertyAssignment(prop) && ts.isIdentifier(prop.name)
            ? prop.name
            : null;
        if (valueNode === null) {
          L.noLowering(
            `the ${ctorName} option '${name}' as this member form`,
            prop,
            "write the callback inline (method shorthand or an inline function/arrow), or pass a function value",
          );
        }
        present.set(name, seen(lowerStreamCallbackValue(L, ctorName, name, valueNode, tuples[name]!.length, (again) => held(name, valueNode, again))));
        continue;
      }
      const full = tuples[name]!.map((t) => (t === "fn" ? null : t));
      // The completion-callback tail: typed by the checker contextually;
      // accept the user's declared func type as the tuple's entry so the
      // prefix check compares like with like.
      const { funcType } = L.lambdaSignature(fnNode);
      const tuple: IrType[] = full.map((t, i) => {
        if (t !== null) return t;
        const declared = funcType.params[i];
        if (declared !== undefined && declared.kind !== "func" && declared.kind !== "dyn") {
          L.noLowering(
            `a '${name}' callback whose parameter ${i} is '${L.fmt(declared)}' where Node passes the completion callback`,
            fnNode!,
          );
        }
        return declared ?? funcOf([], VOID);
      });
      present.set(name, lowerStreamCallback(L, name, fnNode, thisType, tuple));
      continue;
    }
    // Scalar options.
    if (!ts.isPropertyAssignment(prop)) {
      L.unsupported("SC1090", prop, `the ${ctorName} option '${name}' as a shorthand/method member`);
    }
    const value = prop.initializer;
    switch (name) {
      case "highWaterMark": {
        const v = number(name, value);
        out.hwmR = v;
        out.hwmW = v;
        break;
      }
      case "readableHighWaterMark":
        out.hwmR = number(name, value);
        break;
      case "writableHighWaterMark":
        out.hwmW = number(name, value);
        break;
      case "autoDestroy":
        out.autoDestroy = toggle(name, value);
        break;
      case "emitClose":
        out.emitClose = toggle(name, value);
        break;
      case "allowHalfOpen":
        out.allowHalfOpen = toggle(name, value);
        break;
      case "objectMode":
      case "readableObjectMode":
      case "writableObjectMode": {
        // `objectMode: false` is the byte default — admit the literal.
        if (value.kind === ts.SyntaxKind.FalseKeyword) break;
        L.noLowering(
          `${ctorName} in objectMode`,
          prop,
          "object-mode streams have no static chunk type yet — chunks are Buffers (utf8 strings convert at push/write)",
        );
        break;
      }
      case "decodeStrings": {
        if (value.kind === ts.SyntaxKind.TrueKeyword) break; // Node's default
        L.noLowering(`${ctorName} with decodeStrings: false`, prop, "chunks always decode to Buffers here (Node's default)");
        break;
      }
      case "encoding": {
        // The readable-side string-chunk mode: a literal encoding, folded
        // to its canonical name (Writable has no such option). A literal
        // spelling Node does not know is Node's RUNTIME rejection —
        // ERR_UNKNOWN_ENCODING at construction, not a compile fence.
        // Spellings fold as Node folds them ('UTF8' is utf8); '' is no
        // encoding at all (Node's `if (options.encoding)`).
        if (ctorName === "Writable") L.noLowering(`the Writable option 'encoding'`, prop);
        const t = L.typeOf(value);
        const what = `the ${ctorName} option 'encoding'`;
        const read = readHeld(name, value);
        out.encoding = null;
        out.checks.encoding = { guard: null, unknown: null };
        if (t.isStringLiteralType() && t.value === "") {
          out.checks.encoding.guard = foldedArgGuard(L, value, "", [], what, { read, undefinedOk: true });
        } else if (t.isStringLiteralType() && knownBufEncoding(t.value) === undefined) {
          out.checks.encoding = { guard: argGuard(L, value, [t.value], `the encoding of ${what}`, { read }), unknown: t.value };
        } else {
          const enc = bufEncoding(L, what, value, false, read, false);
          out.encoding = enc.canonical;
          out.checks.encoding.guard = enc.guard;
        }
        out.order.guarded(out.checks.encoding.guard);
        break;
      }
      case "defaultEncoding": {
        // utf8 is the byte default: admit the literal. A literal Node does
        // not know ('' included) throws ERR_UNKNOWN_ENCODING at
        // construction. On a pure Readable a valid non-utf8 name governs
        // how push(string) DECODES chunks (Buffer.from(chunk, enc)),
        // lowered as a follow-up readable.pushEncoding. The write-side
        // meaning (what write(string) does) stays fenced on the writable
        // classes. undefined is utf8.
        const t = L.typeOf(value);
        const what = `the ${ctorName} option 'defaultEncoding'`;
        const read = readHeld(name, value);
        const canonical = t.isStringLiteralType() ? knownBufEncoding(t.value) : undefined;
        out.pushEncoding = null;
        out.checks.defaultEncoding = { guard: null, unknown: null };
        if (t.isStringLiteralType() && canonical === undefined) {
          out.checks.defaultEncoding = { guard: argGuard(L, value, [t.value], `the encoding of ${what}`, { read }), unknown: t.value };
        } else if (t.isStringLiteralType() && (canonical === "utf8" || ctorName === "Readable")) {
          out.checks.defaultEncoding.guard = bufEncoding(L, what, value, false, read).guard;
          if (ctorName === "Readable" && t.value !== "utf8" && t.value !== "utf-8") out.pushEncoding = canonical!;
        } else {
          L.noLowering(what, prop, "utf8 (the default) is the supported write-side string encoding");
        }
        out.order.guarded(out.checks.defaultEncoding.guard);
        break;
      }
      case "signal":
        L.noLowering(`the ${ctorName} option 'signal'`, prop, "AbortSignal-driven destruction is not lowered yet");
        break;
      case "captureRejections": {
        // `false` is the default — admit the literal; the rejection-
        // capturing mode has no lowering (async listeners' promises are
        // abandoned unobserved).
        if (value.kind === ts.SyntaxKind.FalseKeyword) break;
        L.noLowering(`the ${ctorName} option 'captureRejections'`, prop, "captureRejections has no lowering (listener rejections are not routed to 'error')");
        break;
      }
      case "readable":
      case "writable": {
        // Duplex side toggles: compile-time literals only (they decide
        // which halves EXIST).
        if (ctorName !== "Duplex") {
          L.noLowering(`the ${ctorName} option '${name}'`, prop);
        }
        if (value.kind === ts.SyntaxKind.TrueKeyword) break;
        if (value.kind === ts.SyntaxKind.FalseKeyword) {
          if (name === "readable") out.readableSide = false;
          else out.writableSide = false;
          break;
        }
        L.noLowering(`the Duplex option '${name}' with a non-literal value`, prop, "the side toggles must be compile-time booleans");
        break;
      }
      case "final": {
        L.noLowering(
          `the ${ctorName} option 'final'`,
          prop,
          ctorName === "Transform"
            ? "a user final on a Transform replaces the _flush composition — no lowering yet"
            : "the final callback is supported on Writable and Duplex",
        );
        break;
      }
      case "construct":
        L.noLowering(`the ${ctorName} option 'construct'`, prop, "deferred construction (_construct) is not lowered yet");
        break;
      case "writev":
        L.noLowering(`the ${ctorName} option 'writev'`, prop, "batched writes (_writev) are not lowered yet — writes deliver one chunk at a time");
        break;
      default:
        L.noLowering(`the ${ctorName} option '${name}'`, prop);
    }
  }
  // Canonical flag order = the accepted list's order. Options win over
  // overridden underscore methods (Node assigns options callbacks onto
  // the instance, shadowing the prototype method).
  for (let i = 0; i < accepted.length; i++) {
    const cb = present.get(accepted[i]!) ?? fallbackCb?.(accepted[i]!) ?? null;
    if (cb) {
      out.flags |= 1 << i;
      out.cbs.push(cb);
    }
  }
  return out;
}

/** A stream construction's operands, and what surrounds it. */
export interface StreamCtorArgs {
  /** The head + flags argument list, then the callbacks. */
  args: IrExpr[];
  /** Runs before the construction: the options in source order, where
   * `args` does not evaluate them so, then the checks of the unproven
   * encodings. */
  pre: IrStmt[];
  /** Node rejects this encoding: `pre`, then the throw, and no stream. */
  unknownEncoding: string | null;
  /** Applied after the construction: setEncoding, readable.pushEncoding. */
  encoding: string | null;
  pushEncoding: string | null;
}

/** The operands of a stream construction or initialization (shared by
 * `new Readable({...})` and a subclass's super(options)). */
export function streamCtorArgs(L: Lowerer, cls: string, arg: ts.Expression | undefined,
  thisType: IrType, loc: SrcLoc, fallbackCb?: (name: string) => IrExpr | null): StreamCtorArgs {
  const shape = streamCtorShape(cls);
  const o = parseStreamOptions(L, cls.slice(1), arg, thisType, shape.accepted, loc, fallbackCb);
  const head = shape.duplexShape
    ? [o.hwmR, o.hwmW, o.autoDestroy, o.emitClose, o.allowHalfOpen,
       boolLit(o.readableSide, loc), boolLit(o.writableSide, loc), f64Lit(o.flags, loc)]
    : [cls === "%Writable" ? o.hwmW : o.hwmR, o.autoDestroy, o.emitClose, f64Lit(o.flags, loc)];
  // Node validates defaultEncoding first; a throw there never reaches the
  // other's check.
  const { defaultEncoding: d, encoding: e } = o.checks;
  const unknownEncoding = d.unknown ?? e.unknown;
  const checks = [...(d.guard?.check ?? []), ...(d.unknown === null ? e.guard?.check ?? [] : [])];
  // A construction that throws reads none of the options: the literal's
  // effects still run, unless its binding's initializer ran them.
  const thrown = unknownEncoding !== null;
  const placed = thrown && o.viaBinding
    ? { stmts: [...(d.guard?.bind ?? []), ...(e.guard?.bind ?? [])], args: [] }
    : o.order.place(L, thrown ? [] : [...head, ...o.cbs], loc);
  return { args: placed.args, pre: [...placed.stmts, ...checks], unknownEncoding, encoding: o.encoding, pushEncoding: o.pushEncoding };
}

/** `new Readable(opts?)` and friends — called from lowerNew once the
 * callee resolved to a builtin stream class. */
export function lowerStreamNew(L: Lowerer, expr: ts.NewExpression, info: ClassInfo): IrExpr {
  const loc = locOf(expr);
  const cls = info.def.name;
  if (!RUNTIME_STREAM_CLASSES.has(cls)) L.unsupported("SC1090", expr, `constructing ${cls}`);
  const thisType: IrType = { kind: "object", className: cls };
  const args = expr.arguments ?? [];
  if (args.length > 1) {
    L.noLowering(`new ${info.def.name.slice(1)} with ${args.length} arguments`, expr, "the supported form takes one options object");
  }
  if (args[0] !== undefined) {
    const dynOpts = dynOptionsValue(L, args[0]);
    if (dynOpts !== null) {
      return { kind: "libCall", fn: `${streamCtorShape(cls).fn}.newDyn` as IrLibFn, args: [dynOpts], type: thisType, loc };
    }
  }
  const fn = `${streamCtorShape(cls).fn}.new` as IrLibFn;
  const parsed = streamCtorArgs(L, cls, args[0], thisType, loc);
  let built: IrExpr;
  if (parsed.unknownEncoding !== null) {
    // Node's state constructors validate encodings first: an unknown
    // spelling never constructs — the whole expression throws.
    built = nodeThrowExpr(1, "ERR_UNKNOWN_ENCODING", `Unknown encoding: ${parsed.unknownEncoding}`, thisType, loc);
  } else {
    built = { kind: "libCall", fn, args: parsed.args, type: thisType, loc };
    if (parsed.pushEncoding !== null) {
      // { defaultEncoding }: chain the push-side decode default (the
      // setEncoding chaining shape — answers the receiver +1).
      built = { kind: "libCall", fn: "readable.pushEncoding", args: [built, strLit(parsed.pushEncoding, loc)], type: thisType, loc };
    }
    if (parsed.encoding !== null) {
      // { encoding }: chain a setEncoding over the fresh stream (the operand
      // temp releases with the frame; setEncoding answers the receiver +1).
      built = { kind: "libCall", fn: "readable.setEncoding", args: [built, strLit(parsed.encoding, loc)], type: thisType, loc };
    }
  }
  return parsed.pre.length === 0 ? built : { kind: "seqExpr", stmts: parsed.pre, result: built, type: thisType, loc };
}
