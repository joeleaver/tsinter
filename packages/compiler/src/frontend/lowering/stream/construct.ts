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
import { foldedArgGuard, guardedOperands, type ArgGuard } from "../exprs/literal-arg.js";
import { boundTargetParts } from "../exprs/dispatch.js";
import { mayWriteBindings } from "../stmts/expr-statement-helpers.js";
import { holdOperands, readableLater, readLater } from "../exprs/operand-hold.js";
import { asDynOperand } from "../exprs/unary.js";
import { BOOL, F64, IrExpr, IrLibFn, IrStmt, IrType, RUNTIME_STREAM_CLASSES, SrcLoc, VOID, funcOf } from "../../../ir/nodes.js";
import { lowerStreamCallback, cbTuples, lowerStreamCallbackValue } from "./callbacks.js";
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
  /** A LITERAL encoding/defaultEncoding spelling Node does not know: the
   * construction lowers to Node's runtime ERR_UNKNOWN_ENCODING TypeError
   * (the state constructors validate encodings up front). */
  badEncoding: string | null;
  /** A Readable's valid non-utf8 `defaultEncoding` (canonical): applied
   * as a follow-up readable.pushEncoding — push(string) decodes through
   * it (Node's Buffer.from(chunk, state.defaultEncoding)). */
  pushEncoding: string | null;
  /** Present callbacks in canonical order with their flag bits. */
  flags: number;
  cbs: IrExpr[];
  /** Evaluated before the construction's operands (hoistAhead,
   * inSourceOrder). An unproven `encoding` (SEMANTICS.md S162 item 8):
   * `pre` evaluates the options ahead of it, in source order, then the encoding itself;
   * the guard's check runs once the options behind it have evaluated,
   * before construction (Node's state constructors validate it). */
  encGuard: ArgGuard | null;
  pre: IrStmt[];
  /** The option values `pre` does not evaluate, in source order. */
  lowered: IrExpr[];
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
 * guard — all defaults). */
function followOptionsArg(L: Lowerer, arg: ts.Expression | undefined): ts.Expression | null | undefined {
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
    badEncoding: null,
    pushEncoding: null,
    flags: 0,
    cbs: [],
    encGuard: null,
    pre: [],
    lowered: [],
  };
  const followed = followOptionsArg(L, arg);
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
  // Where the options were followed through a `const`, its initializer
  // already ran: a member is read off the binding, never evaluated again
  // (valueOfBinding; the encoding's guard, below).
  const viaBinding = optsLit !== undefined && arg !== undefined && skipParens(arg) !== optsLit;
  const lowerValue = (value: ts.Expression, prop: ts.ObjectLiteralElementLike, name: string, lower: () => IrExpr): IrExpr => {
    const v = viaBinding ? valueOfBinding(L, arg!, value, prop, name, lower) : lower();
    out.lowered.push(v);
    return v;
  };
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
        present.set(name, lowerValue(valueNode, prop, name, () => lowerStreamCallbackValue(L, ctorName, name, valueNode, tuples[name]!.length)));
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
        const v = lowerValue(value, prop, name, () => L.lowerExprExpecting(value, F64));
        out.hwmR = v;
        out.hwmW = v;
        break;
      }
      case "readableHighWaterMark":
        out.hwmR = lowerValue(value, prop, name, () => L.lowerExprExpecting(value, F64));
        break;
      case "writableHighWaterMark":
        out.hwmW = lowerValue(value, prop, name, () => L.lowerExprExpecting(value, F64));
        break;
      case "autoDestroy":
        out.autoDestroy = lowerValue(value, prop, name, () => L.lowerExprExpecting(value, BOOL));
        break;
      case "emitClose":
        out.emitClose = lowerValue(value, prop, name, () => L.lowerExprExpecting(value, BOOL));
        break;
      case "allowHalfOpen":
        out.allowHalfOpen = lowerValue(value, prop, name, () => L.lowerExprExpecting(value, BOOL));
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
        const what = `the ${ctorName} option 'encoding'`;
        const read = viaBinding ? () => memberOfBinding(L, arg!, "encoding", prop) : undefined;
        const t = L.typeOf(value);
        if (t.isStringLiteralType() && t.value === "") {
          out.encGuard = foldedArgGuard(L, value, "", [], what, { read, undefinedOk: true });
        } else if (t.isStringLiteralType() && knownBufEncoding(t.value) === undefined) {
          out.badEncoding = t.value;
        } else {
          const enc = bufEncoding(L, what, value, false, read, false);
          out.encoding = enc.canonical;
          out.encGuard = enc.guard;
        }
        if (out.encGuard !== null) hoistAhead(L, out, present, loc);
        break;
      }
      case "defaultEncoding":
        // utf8 is the byte default — admit the literal. A literal Node
        // does not know throws ERR_UNKNOWN_ENCODING at construction (the
        // state ctor validates it), Node's ladder. On a pure Readable a
        // valid non-utf8 name governs how push(string) DECODES chunks
        // (Buffer.from(chunk, enc)) — lowered as a follow-up
        // readable.pushEncoding. The write-side meaning (what
        // write(string) does) stays fenced on the writable classes.
        {
          const t = L.typeOf(value);
          if (t.isStringLiteralType() && (t.value === "utf8" || t.value === "utf-8")) break;
          if (t.isStringLiteralType() && knownBufEncoding(t.value) === undefined) {
            out.badEncoding = t.value;
            break;
          }
          if (t.isStringLiteralType() && ctorName === "Readable") {
            out.pushEncoding = knownBufEncoding(t.value)!;
            break;
          }
        }
        L.noLowering(
          `the ${ctorName} option 'defaultEncoding'`,
          prop,
          "utf8 (the default) is the supported write-side string encoding",
        );
        break;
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

/** An unproven encoding's place in the options: every option value
 * lowered ahead of it is evaluated first, in source order, into a local
 * the construction reads (unless nothing the encoding or a later option
 * runs can change it: readLater), then the encoding (the guard's
 * bind). */
function hoistAhead(L: Lowerer, out: StreamOptions, present: Map<string, IrExpr>, loc: SrcLoc): void {
  const refs = new Map<IrExpr, IrExpr>();
  for (const e of out.lowered) {
    const now = readLater(L, e, out.pre, loc);
    if (now !== null) {
      refs.set(e, now);
      continue;
    }
    const t = L.declareHiddenLocal("%sopt", e.type);
    out.pre.push({ kind: "varDecl", localId: t.id, init: e, loc });
    refs.set(e, { kind: "varRef", localId: t.id, type: e.type, loc });
  }
  out.lowered = [];
  const ref = (e: IrExpr): IrExpr => refs.get(e) ?? e;
  out.hwmR = ref(out.hwmR);
  out.hwmW = ref(out.hwmW);
  out.autoDestroy = ref(out.autoDestroy);
  out.emitClose = ref(out.emitClose);
  out.allowHalfOpen = ref(out.allowHalfOpen);
  for (const [k, v] of present) present.set(k, ref(v));
  out.pre.push(...out.encGuard!.bind);
}

/** The construction's operands `args`, in the library call's order, with
 * the option values evaluated once each in source order, as Node builds
 * the options object: where the call's order is another one (a callback
 * written ahead of `highWaterMark`), reads a value twice (a Duplex's
 * `highWaterMark`) or not at all (one a later option replaces), `pre`
 * evaluates them first (holdOperands). */
function inSourceOrder(L: Lowerer, o: StreamOptions, args: IrExpr[], loc: SrcLoc): IrExpr[] {
  const placed = o.lowered.filter((e) => !readableLater(L, e));
  const read = args.filter((a) => placed.includes(a));
  if (read.length === placed.length && read.every((a, i) => a === placed[i])) return args;
  const { stmts, values } = holdOperands(L, o.lowered, "%sopt", loc);
  o.pre.push(...stmts);
  return args.map((a) => values[o.lowered.indexOf(a)] ?? a);
}

const skipParens = (e: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(e) ? skipParens(e.expression) : e);

/** The member `name` of the options binding `arg` (a `const`-initialized
 * record), read at run time. */
function memberOfBinding(L: Lowerer, arg: ts.Expression, name: string, at: ts.Node): IrExpr {
  const obj = L.lowerExpr(arg);
  const field = obj.type.kind === "record" ? L.shapes.get(obj.type.shapeId)?.fields.find((f) => f.name === name) : undefined;
  if (obj.type.kind !== "record" || field === undefined) {
    L.noLowering(`an options binding whose '${name}' the program text does not prove`, at, "write the option in the options literal at the construction");
  }
  return { kind: "recordGet", obj, shapeId: obj.type.shapeId, field: name, type: field.type, loc: locOf(at) };
}

/** The option `name` of an options literal followed through the binding
 * `arg`, whose initializer evaluated its `value` when it ran. `lower`
 * lowers `value` here only where that gives the same value (readableLater:
 * a literal, a `const`, a variable nothing writes); any other is the
 * member the binding holds. */
function valueOfBinding(L: Lowerer, arg: ts.Expression, value: ts.Expression, prop: ts.ObjectLiteralElementLike, name: string, lower: () => IrExpr): IrExpr {
  if (!mayWriteBindings(value)) {
    const v = lower();
    if (readableLater(L, v)) return v;
  }
  boundTargetParts.set(value, memberOfBinding(L, arg, name, prop));
  try {
    return lower();
  } finally {
    boundTargetParts.delete(value);
  }
}

/** The head + flags argument list of a stream construction/initialization
 * (shared by `new Readable({...})` and a subclass's super(options)),
 * plus the parsed `encoding` option (applied as a follow-up setEncoding). */
export function streamCtorArgs(L: Lowerer, cls: string, arg: ts.Expression | undefined,
  thisType: IrType, loc: SrcLoc, fallbackCb?: (name: string) => IrExpr | null): {
  args: IrExpr[]; encoding: string | null; badEncoding: string | null; pushEncoding: string | null; encGuard: ArgGuard | null; pre: IrStmt[];
} {
  const shape = streamCtorShape(cls);
  const o = parseStreamOptions(L, cls.slice(1), arg, thisType, shape.accepted, loc, fallbackCb);
  const head = shape.duplexShape
    ? [o.hwmR, o.hwmW, o.autoDestroy, o.emitClose, o.allowHalfOpen,
       boolLit(o.readableSide, loc), boolLit(o.writableSide, loc), f64Lit(o.flags, loc)]
    : [cls === "%Writable" ? o.hwmW : o.hwmR, o.autoDestroy, o.emitClose, f64Lit(o.flags, loc)];
  return { args: inSourceOrder(L, o, [...head, ...o.cbs], loc), encoding: o.encoding, badEncoding: o.badEncoding, pushEncoding: o.pushEncoding, encGuard: o.encGuard, pre: o.pre };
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
  if (parsed.badEncoding !== null) {
    // Node's state constructors validate encodings first: an unknown
    // spelling never constructs — the whole expression throws.
    return nodeThrowExpr(1, "ERR_UNKNOWN_ENCODING", `Unknown encoding: ${parsed.badEncoding}`, thisType, loc);
  }
  // An unproven encoding: the options ahead of it and it evaluated (pre),
  // then the rest of the construction's operands, then its check.
  const guard = parsed.encGuard && { ...parsed.encGuard, bind: [] };
  const constructed = guardedOperands(L, guard, parsed.args, [], (ctorArgs) => {
    let built: IrExpr = { kind: "libCall", fn, args: ctorArgs, type: thisType, loc };
    if (parsed.pushEncoding !== null) {
      // { defaultEncoding }: chain the push-side decode default (the
      // setEncoding chaining shape — answers the receiver +1).
      built = { kind: "libCall", fn: "readable.pushEncoding", args: [built, strLit(parsed.pushEncoding, loc)], type: thisType, loc };
    }
    if (parsed.encoding === null) return built;
    // { encoding }: chain a setEncoding over the fresh stream (the operand
    // temp releases with the frame; setEncoding answers the receiver +1).
    return { kind: "libCall", fn: "readable.setEncoding", args: [built, strLit(parsed.encoding, loc)], type: thisType, loc };
  }, loc);
  return parsed.pre.length === 0 ? constructed : { kind: "seqExpr", stmts: parsed.pre, result: constructed, type: thisType, loc };
}
