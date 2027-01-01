/* Own-key tests: hasOwnProperty and Object.hasOwn on records, arrays and
 * classes, and the record presence helpers behind them. */
import { extrasHasOwn } from "../array-extras/table.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { lateKey } from "../objmodel/keys.js";
import { fenceNodeClassKeyWalk } from "../node-class-fence.js";
import {
  BOOL,
  F64,
  IrExpr,
  IrStmt,
  IrType,
  STRING,
  SrcLoc,
  UNDEFINED_T,
  VOID,
  shapeHasAccessorSlots,
} from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { recordHasOwnIndexHelper } from "../stdlib-members/object-statics.js";
import { orderedPresence } from "../record-order/key-walk.js";
import { OBJECT_PROTO_NAMES, protoMissCall } from "../exprs/in-proto.js";
import { forInArrayKey } from "../exprs/element-access.js";
import { holeFencedArray, plainFieldPresent } from "../exprs/holes.js";
import { undefinedAsText } from "../exprs/undef-values.js";
import { droppableStatic } from "../exprs/operands.js";
import { undefRecvGuard, undefToObjectGuard } from "../exprs/undef-guards.js";
import { probeLower } from "../exprs/probes.js";
import { asDynOperand } from "../exprs/unary.js";
import { noteUndecided } from "../record-order/undecided.js";
import { v8Callee } from "./call-printer.js";
import { holdLengths } from "../tuple-length.js";
import { afterStmts } from "../exprs/carried-tests.js";

/** `r.hasOwnProperty(k)` on a RECORD receiver, inherited from
   * Object.prototype (the shape declares no member of that name): the
   * same own-key answer as `Object.hasOwn(r, k)` — declared names (an
   * optional field by its value tag), then an index-signature shape's
   * overflow keys; the key is ToPropertyKey'd the same way. One
   * difference from Object.hasOwn: the method is READ off the receiver
   * first, so an index-signature record holding an own "hasOwnProperty"
   * key shadows it, and calling a non-function value is Node's
   * `TypeError: <callee> is not a function`, thrown after the argument
   * evaluated. A shape whose values may be callable keeps the fence (Node
   * would call the stored function). */
  export function lowerRecordHasOwnPropertyCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    if (access.name.text !== "hasOwnProperty" || call.arguments.length !== 1) return null;
    const keyNode = call.arguments[0]!;
    if (ts.isSpreadElement(keyNode)) return null;
    if (!L.isStdlibMember(access)) return null;
    const recvT = L.mapTypeOf(L.typeOf(access.expression));
    if (recvT?.kind === "array") return lowerArrayHasOwnProperty(L, call, access, keyNode);
    if (recvT?.kind !== "record") return null;
    const shape = L.shapes.get(recvT.shapeId);
    if (!shape || shape.tuple || (!shape.indexValue && shapeHasAccessorSlots(shape))) return null;
    if (shape.fields.some((f) => f.name === "hasOwnProperty")) return null;
    const iv = shape.indexValue;
    const mayCall = (t: IrType): boolean =>
      t.kind === "func" || t.kind === "dyn" || t.kind === "jsval" ||
      (t.kind === "union" && (L.unions.get(t.unionId)?.arms.some((a) => mayCall(a)) ?? true));
    if (iv && mayCall(iv)) return null;
    const spelled = iv ? v8Callee(access) : "";
    if (spelled === null) return null;
    const loc = locOf(call);
    const stmts: IrStmt[] = [];
    const bind = (e: IrExpr, tag: string): IrExpr => {
      if (droppableStatic(e)) return holdLengths(L, e, stmts, loc);
      const t = L.declareHiddenLocal(tag, e.type);
      stmts.push({ kind: "varDecl", localId: t.id, init: e, loc });
      return { kind: "varRef", localId: t.id, type: e.type, loc };
    };
    const lowered = undefRecvGuard(L, L.lowerExpr(access.expression), "hasOwnProperty", loc);
    if (lowered.type.kind !== "record") return null; // probe/lower drift: keep the fence
    const receiver = bind(lowered, "%hop.r");
    let key = L.lowerExpr(keyNode);
    if (key.type.kind === "f64" || key.type.kind === "bool" || key.type.kind === "dyn") {
      key = { kind: "toString", operand: key, type: STRING, loc: locOf(keyNode) };
    }
    if (key.type.kind !== "string") return null;
    key = bind(undefinedAsText(key, locOf(keyNode)), "%hop.k");
    const recShapeId = (receiver.type as IrType & { kind: "record" }).shapeId;
    const helper = iv ? recordHasOwnIndexHelper(L, recShapeId, loc) : recordHasOwnHelper(L, recShapeId, loc);
    if (iv) {
      const guard = hasOwnPropertyShadowGuard(L, recShapeId, helper, loc);
      stmts.push({
        kind: "exprStmt",
        expr: { kind: "call", callee: guard, args: [receiver, { kind: "strLit", value: `${spelled} is not a function`, type: STRING, loc }], type: VOID, loc },
        loc,
      });
    }
    const result: IrExpr = { kind: "call", callee: helper, args: [receiver, key], type: BOOL, loc };
    return afterStmts(stmts, result, loc);
  }

/** `arr.hasOwnProperty(k)` on an ARRAY: its own keys are "length" and
   * the in-range canonical indices (a static array has no holes and no
   * other own properties). Number keys: an integer in [0, length). String
   * keys: a literal answers at compile time; a `for (const k in arr)` key is
   * a canonical index by construction, so Number(k) < length (n8n's
   * `connections[src][type].hasOwnProperty(inputIndex)`). Any other
   * string key keeps the fence (the canonical-index test has no lowering). */
  function lowerArrayHasOwnProperty(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression, keyNode: ts.Expression,): IrExpr | null {
    const loc = locOf(call);
    const keyT = L.mapTypeOf(L.typeOf(keyNode))?.kind;
    const literal = ts.isStringLiteralLike(keyNode) ? keyNode.text : null;
    if (keyT !== "f64" && literal === null && !(keyT === "string" && forInArrayKey(L, keyNode))) return null;
    const stmts: IrStmt[] = [];
    const bind = (e: IrExpr, tag: string): IrExpr => {
      if (droppableStatic(e)) return holdLengths(L, e, stmts, loc);
      const t = L.declareHiddenLocal(tag, e.type);
      stmts.push({ kind: "varDecl", localId: t.id, init: e, loc });
      return { kind: "varRef", localId: t.id, type: e.type, loc };
    };
    const lowered = undefRecvGuard(L, L.lowerExpr(access.expression), "hasOwnProperty", loc);
    if (lowered.type.kind !== "array") return null;
    // Holes (SEMANTICS.md S119): a hole is not an own index, but this tier
    // stores it as the slot's undefined — once the program has made one,
    // an array holding undefined takes the named fence (the for-in rule).
    const arr = bind(holeFencedArray(L, lowered, "hasOwnProperty", loc), "%hop.a");
    const len: IrExpr = { kind: "arrIntrinsic", method: "length", receiver: arr, args: [], type: F64, loc };
    const num = (v: number): IrExpr => ({ kind: "numLit", value: v, type: F64, loc });
    const and = (l: IrExpr, r: IrExpr): IrExpr => ({ kind: "logical", op: "&&", left: l, right: r, type: BOOL, loc });
    // the named members of an array-extending interface's value
    // (array-extras/table.ts), when some value of this core carries them
    const extra = (key: IrExpr): IrExpr | null => extrasHasOwn(L, arr, key, loc);
    const or = (l: IrExpr, r: IrExpr | null): IrExpr => (r === null ? l : { kind: "logical", op: "||", left: l, right: r, type: BOOL, loc });
    let result: IrExpr;
    if (literal !== null) {
      L.lowerExpr(keyNode); // a literal: nothing to evaluate
      if (literal === "length") result = { kind: "boolLit", value: true, type: BOOL, loc };
      else if (/^(0|[1-9][0-9]*)$/.test(literal) && Number(literal) <= 2 ** 32 - 2) {
        result = { kind: "bin", op: "<", left: num(Number(literal)), right: len, type: BOOL, loc };
      } else result = extra({ kind: "strLit", value: literal, type: STRING, loc }) ?? { kind: "boolLit", value: false, type: BOOL, loc };
    } else {
      let k = L.lowerExpr(keyNode);
      let named: IrExpr | null = null;
      if (k.type.kind === "string") {
        k = bind(k, "%hop.s");
        named = extra(k);
        k = { kind: "libCall", fn: "num.fromString", args: [k], type: F64, loc: k.loc };
      }
      if (k.type.kind !== "f64") return null;
      k = bind(k, "%hop.k");
      if (named === null) named = extra({ kind: "toString", operand: k, type: STRING, loc } as IrExpr);
      // An integer in [0, length): -0 is "0"; NaN and fractions are not indices.
      result = and(
        and({ kind: "bin", op: ">=", left: k, right: num(0), type: BOOL, loc }, { kind: "bin", op: "<", left: k, right: len, type: BOOL, loc }),
        { kind: "bin", op: "===", left: { kind: "bin", op: "%", left: k, right: num(1), type: F64, loc }, right: num(0), type: BOOL, loc },
      );
      result = or(result, named);
    }
    return afterStmts(stmts, result, loc);
  }

/** Interned `%obj.hopShadow.<n>(r, msg)`: the index-signature record
   * owns a "hasOwnProperty" key (the method read finds that value, never a
   * function here) — Node's TypeError with the call site's text. */
  function hasOwnPropertyShadowGuard(L: Lowerer, shapeId: string, hasOwn: string, loc: SrcLoc): string {
    const key = `obj.hopShadow:${shapeId}`;
    const existing = L.arrHofHelpers.get(key);
    if (existing) return existing;
    const name = `%obj.hopShadow.${L.arrHofHelpers.size}`;
    L.arrHofHelpers.set(key, name);
    const recT: IrType = { kind: "record", shapeId };
    const rRef: IrExpr = { kind: "varRef", localId: "r.0", type: recT, loc };
    const mRef: IrExpr = { kind: "varRef", localId: "m.0", type: STRING, loc };
    L.liftedFns.push({
      name,
      params: [
        { localId: "r.0", name: "r", type: recT },
        { localId: "m.0", name: "m", type: STRING },
      ],
      returnType: VOID,
      locals: [
        { id: "r.0", name: "r", type: recT, mutable: false },
        { id: "m.0", name: "m", type: STRING, mutable: false },
      ],
      body: [{
        kind: "if",
        cond: { kind: "call", callee: hasOwn, args: [rRef, { kind: "strLit", value: "hasOwnProperty", type: STRING, loc }], type: BOOL, loc },
        then: [{
          kind: "throw",
          value: { kind: "libCall", fn: "error.new", args: [mRef], type: { kind: "object", className: "%TypeError" }, loc },
          loc,
        }],
        else_: null,
        loc,
      }],
      loc,
    });
    return name;
  }

/** `A.hasOwnProperty(lit)` on a PROGRAM CLASS constructor: the own
   * properties of a class object are compile-time-known — its OWN static
   * member names (fields, methods, accessors; inherited statics live on
   * the base, not here) plus the function-object trio prototype/name/
   * length — so a literal key folds to a constant. Builtin classes and
   * non-literal keys keep the fence. */
  export function lowerClassHasOwnPropertyCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    if (access.name.text !== "hasOwnProperty" || call.arguments.length !== 1) return null;
    if (!ts.isIdentifier(access.expression)) return null;
    const argNode = call.arguments[0]!;
    if (!ts.isStringLiteralLike(argNode)) return null;
    if (!L.isStdlibMember(access)) return null;
    const sym = L.resolveValueSymbol(access.expression);
    const info = sym ? L.classBySymbol.get(sym) : undefined;
    if (!info || !info.decl) return null; // builtin/runtime classes keep the fence
    const key = argNode.text;
    const own = new Set(["prototype", "name", "length"]);
    for (const m of info.decl.members) {
      const isStatic = ts.canHaveModifiers(m) &&
        (ts.getModifiers(m) ?? []).some((mod) => mod.kind === ts.SyntaxKind.StaticKeyword);
      if (!isStatic) continue;
      if (
        !ts.isPropertyDeclaration(m) && !ts.isMethodDeclaration(m) &&
        !ts.isGetAccessorDeclaration(m) && !ts.isSetAccessorDeclaration(m)
      ) {
        continue; // static blocks and constructors carry no own name
      }
      if (ts.isIdentifier(m.name) || ts.isStringLiteralLike(m.name)) own.add(m.name.text);
      else return null; // computed static names — the answer isn't static
    }
    return { kind: "boolLit", value: own.has(key), type: BOOL, loc: locOf(call) };
  }

  /** Interned `%obj.hasOwn.<n>(r, k)` — Object.hasOwn's membership walk
   * over a signature-free record shape: the key compares against each
   * declared field name, undefined-armed fields answering by their tag
   * (a key is own exactly when Object.keys would list it — the two share
   * the guard), everything else true, no match false. */
  function recordHasOwnHelper(L: Lowerer, shapeId: string, loc: SrcLoc): string {
    return recordKeyPresenceHelper(L, shapeId, "hasOwn", loc);
  }

  /** GH #247: for-in's per-visit presence re-check over a record shape —
   * Node skips a key deleted before the walk reaches it (HasProperty just
   * before each visit). `%obj.forInLive.<n>(r, k)` answers like
   * Object.hasOwn for the declared fields whose key can be absent, and true
   * for every other key (a required field; a hybrid's added key, which no
   * lowered delete removes). An absent optional field named like an
   * Object.prototype member stops by name: Node would find the inherited
   * member and visit it (SEMANTICS.md S015). Null when no field's key can
   * be absent (the snapshot alone is exact). */
  export function recordForInLiveHelper(L: Lowerer, shapeId: string, loc: SrcLoc): string | null {
    const shape = L.shapes.get(shapeId);
    if (!shape) return null;
    const mayBeAbsent = shape.fields.some((f) =>
      f.internal !== true && (f.optional === true || (f.type.kind === "union" && L.armTag(f.type.unionId, UNDEFINED_T) >= 0)));
    if (!mayBeAbsent) return null;
    return recordKeyPresenceHelper(L, shapeId, "forIn", loc);
  }

  /** Is field `f` an own key of the record `rRef` (of shape `shapeId`) on
   * the fast path? An undefined-armed field answers by its tag (the S091
   * key rule, L.markPresence), a plain field through the S119 (i) flags,
   * any other field true. */
  function recordFieldFastPresence(L: Lowerer, rRef: IrExpr, shapeId: string, f: { name: string; type: IrType }, loc: SrcLoc): IrExpr {
    noteUndecided(L, shapeId, f.name, loc);
    const read: IrExpr = { kind: "recordGet", obj: rRef, shapeId, field: f.name, type: f.type, loc };
    const utag = f.type.kind === "union" ? L.armTag(f.type.unionId, UNDEFINED_T) : -1;
    if (utag >= 0 && f.type.kind === "union") {
      return L.markPresence({ kind: "unionIsTag", unionId: f.type.unionId, tag: utag, negated: true, value: read, type: BOOL, loc }, shapeId, f.name);
    }
    return plainFieldPresent(read, loc) ?? { kind: "boolLit", value: true, type: BOOL, loc };
  }

  /** Object.hasOwn(r, "<f>") for a declared field `f` of a plain record
   * shape (what Object.keys lists, off the fast path included): null when
   * the key is always present. The strict deep comparison's key check. */
  export function recordFieldOwnTest(L: Lowerer, rRef: IrExpr, shapeId: string, f: { name: string; type: IrType; optional?: boolean }, loc: SrcLoc): IrExpr | null {
    const fast = recordFieldFastPresence(L, rRef, shapeId, f, loc);
    if (f.optional !== true && fast.kind === "boolLit" && fast.value) return null;
    return f.optional === true ? orderedPresence(L, rRef, shapeId, f.name, fast, loc) : fast;
  }

  function recordKeyPresenceHelper(L: Lowerer, shapeId: string, mode: "hasOwn" | "forIn", loc: SrcLoc): string {
    const key = mode === "hasOwn" ? `obj.hasOwn:${shapeId}` : `obj.forInLive:${shapeId}`;
    const existing = L.arrHofHelpers.get(key);
    if (existing) return existing;
    const helper = mode === "hasOwn" ? `%obj.hasOwn.${L.arrHofHelpers.size}` : `%obj.forInLive.${L.arrHofHelpers.size}`;
    L.arrHofHelpers.set(key, helper);
    const shape = L.shapes.get(shapeId)!;
    const recT: IrType = { kind: "record", shapeId };
    const rRef: IrExpr = { kind: "varRef", localId: "r.0", type: recT, loc };
    const kRef: IrExpr = { kind: "varRef", localId: "k.0", type: STRING, loc };
    const body: IrStmt[] = [];
    for (const f of shape.fields) {
      if (mode === "forIn" && f.internal === true) continue;
      const answer0 = recordFieldFastPresence(L, rRef, shapeId, f, loc);
      // for-in: a key that is always present needs no test (the miss
      // answer below is true)
      if (mode === "forIn" && answer0.kind === "boolLit" && answer0.value && f.optional !== true) continue;
      // GH #132: off the fast path the record's own order answers.
      const answer = f.optional === true ? orderedPresence(L, rRef, shapeId, f.name, answer0, loc) : answer0;
      body.push({
        kind: "if",
        cond: { kind: "strEq", negated: false, left: kRef, right: { kind: "strLit", value: f.name, type: STRING, loc }, type: BOOL, loc },
        // GH #132: off the fast path the record's own order answers.
        then: [{
          kind: "return",
          value: mode === "forIn" && OBJECT_PROTO_NAMES.has(f.name)
            ? { kind: "logical", op: "||", left: orderedPresence(L, rRef, shapeId, f.name, answer, loc), right: protoMissCall(L, kRef, loc), type: BOOL, loc }
            : orderedPresence(L, rRef, shapeId, f.name, answer, loc),
          loc,
        }],
        else_: null,
        loc,
      });
    }
    body.push({ kind: "return", value: { kind: "boolLit", value: mode === "forIn", type: BOOL, loc }, loc });
    L.liftedFns.push({
      name: helper,
      params: [
        { localId: "r.0", name: "r", type: recT },
        { localId: "k.0", name: "k", type: STRING },
      ],
      returnType: BOOL,
      locals: [
        { id: "r.0", name: "r", type: recT, mutable: true },
        { id: "k.0", name: "k", type: STRING, mutable: false },
      ],
      body,
      loc,
    });
    return helper;
  }

/** `Object.hasOwn(recv, key)` (and `Object.prototype.hasOwnProperty.call(
 * recv, key)`, the same own-key test): a checked-dynamic receiver's runtime
 * probe, or a record's own-key answer; null keeps the caller's fence. */
export function lowerHasOwnCall(L: Lowerer, call: ts.CallExpression, recvNode: ts.Expression, keyNode: ts.Expression): IrExpr | null {
    const probed = probeLower(L, recvNode);
    // A CHECKED-DYNAMIC receiver (the JS file-scope object-literal
    // identity story): the runtime dyn probe — OBJ member presence, ARR
    // index bounds, Node's ToObject TypeError on nullish.
    if (probed?.type.kind === "dyn" || (L.sharedDynamic && probed?.type.kind === "jsval")) {
      const loc = locOf(call);
      const receiver = asDynOperand(L.lowerExpr(recvNode));
      let key = asDynOperand(L.lowerExpr(keyNode));
      if (key.type.kind === "f64" || key.type.kind === "bool" || key.type.kind === "dyn") {
        key = { kind: "toString", operand: key, type: STRING, loc: locOf(keyNode) };
      }
      if (key.type.kind !== "string") return null;
      // Object.hasOwn tests the receiver, then converts the key;
      // hasOwnProperty.call converts first (Node, by run).
      const own = ts.isPropertyAccessExpression(call.expression) && call.expression.name.text === "hasOwn";
      return { kind: "libCall", fn: "dyn.hasOwn", args: [receiver, own ? lateKey(key) : key], type: BOOL, loc };
    }
    if (probed?.type.kind !== "record") return null;
    fenceNodeClassKeyWalk(L, probed.type, recvNode, "Object.hasOwn");
    const shape = L.shapes.get(probed.type.shapeId);
    if (!shape || shape.tuple || (!shape.indexValue && shapeHasAccessorSlots(shape))) return null;
    const loc = locOf(call);
    const receiver = undefToObjectGuard(L, L.lowerExpr(recvNode), locOf(call));
    if (receiver.type.kind !== "record") return null; // probe/lower drift: keep the fence
    let key = L.sharedDynamic ? asDynOperand(L.lowerExpr(keyNode)) : L.lowerExpr(keyNode);
    // Number/boolean/dyn keys stringify — ToPropertyKey, the keyed-write
    // path's rule; symbol and composite keys keep the fence.
    if (key.type.kind === "f64" || key.type.kind === "bool" || key.type.kind === "dyn") {
      key = { kind: "toString", operand: key, type: STRING, loc: locOf(keyNode) };
    }
    if (key.type.kind !== "string") return null;
    key = undefinedAsText(key, locOf(keyNode)); // GH #104: ToPropertyKey of undefined is "undefined"
    // Index-signature shapes (Step 2B): own membership is the declared
    // names plus the overflow keys (stdlib-members/object-statics.ts).
    const helper = shape.indexValue ? recordHasOwnIndexHelper(L, receiver.type.shapeId, loc) : recordHasOwnHelper(L, receiver.type.shapeId, loc);
    return { kind: "call", callee: helper, args: [receiver, key], type: BOOL, loc };
  
}
