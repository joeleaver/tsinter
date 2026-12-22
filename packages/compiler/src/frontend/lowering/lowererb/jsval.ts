/* Lowerer part: lifting into jsval: which values can be lifted, the lift expressions
 * and helpers for unions, records and arrays, dyn boxes, constant lambda
 * closures and jsvalIn.
 *
 * Installed on Lowerer.prototype by installPart (lowerer.ts). */
import { valueOfArm } from "../thenables/void-kept.js";
import * as ts from "../../ts7/adapter.js";
import { classFuncBox, fencedValue, classViewOf, viewableClass } from "../class-views.js";
import { unsupportedDiag } from "../../../diagnostics/registry/unsupported.js";
import {
  type IrExpr,
  type IrLocal,
  type IrStmt,
  type IrType,
  type SrcLoc,
  arrayOf,
  BOOL,
  DYN,
  canMarshalTypedFuncIntoIsland,
  isReservedField,
  isUnitType,
  JSVAL,
  STRING,
  VOID,
  JSON_SAFE_DEPTH_BUDGET,
  typeKey,
} from "../../../ir/nodes.js";
import { liftForwarded } from "../island-views/forwarded.js";
import { exitsAsThenable, thenIntoDynamic } from "../thenables/island.js";
import { viewOf } from "../island-views/view-of.js";
import { isTypedComposite } from "../island-views/shared.js";
import { boundaryIntoIslandMsg } from "../surfaces/island.js";
import { dynboxClosure } from "../width-instances.js";
import { jsvalIn } from "../island/marshal-in.js";
import { orderedFieldStmts } from "../record-order/key-walk.js";
import { orderedShape } from "../record-order/shape.js";
import { PoisonError } from "../lower-errors.js";
import { literalAgain } from "../calls/lambdas.js";
import { fnProtoOfValueNode } from "../fn-box-facts.js";
import type { Lowerer } from "../lowerer.js";
import type { PartMethods } from "../../../partial-class/install-part.js";
import { flagProvableBuffer } from "../bytes-view-mark.js";

export const lwJsvalPart = {
  /** One world: does every leaf a view of `t` would lift have a dynamic
   * form (jsvalLiftExpr's cases)? A composite with a leaf that has none (a
   * Map) keeps the boundary refusal instead of a view. A symbol has one on
   * the engine-free lanes, but only by value: callers also check
   * symbolsLiftByValue (island-views/view-of.ts), which keeps a view's
   * symbol slot refused. */
  viewLeavesLiftable(t: IrType, seen: Set<string> = new Set()): boolean {
    const k = typeKey(t);
    if (seen.has(k)) return true;
    seen.add(k);
    if (t.kind === "jsval" || t.kind === "dyn" || t.kind === "func" || t.kind === "bytes" || t.kind === "url" || isUnitType(t)) return true;
    if (t.kind === "symbol") return this.sharedDynamic && !this.engine;
    if (t.kind === "array") return this.viewLeavesLiftable(t.elem, seen);
    if (t.kind === "record") {
      const shape = this.shapes.get(t.shapeId);
      if (!shape) return false;
      return shape.fields.every((f) => this.viewLeavesLiftable(f.type, seen)) && (shape.indexValue === undefined || this.viewLeavesLiftable(shape.indexValue, seen));
    }
    if (t.kind === "union") return (this.unions.get(t.unionId)?.arms ?? []).every((a) => this.viewLeavesLiftable(a, seen));
    if (viewableClass(this, t)) return true;
    return this.boundarySafe(t);
  },

  /** True when a static value can become ONE island value: jsval itself,
   * anything boundary-safe (the deep JSON marshal), a record whose fields
   * all can (built as an island OBJECT literal, field by field), or an
   * array of such (built as an island ARRAY, element by element). The
   * lift beyond boundarySafe exists for jsval-BEARING composites —
   * `{ role: string; content: any[] }[]` flowing into an `any[]` slot —
   * which have no JSON serialization (a handle isn't JSON) but an honest
   * per-field construction. Recursion terminates: recursive shapes are
   * rejected at mapping time. */
  jsvalLiftable(t: IrType, visiting: Set<string> = new Set(), depth = 0): boolean {
    // A type graph deeper than the JSON walk's budget answers false (the
    // value refuses by name at its use), never a stack overflow.
    if (depth > JSON_SAFE_DEPTH_BUDGET) return false;
    if (t.kind === "jsval") return true;
    if (this.boundarySafe(t) || exitsAsThenable(this, t)) return true;
    // A RegExp shares by reference on the engine-free lanes (jsvalLiftExpr).
    if (t.kind === "regex") return this.regexSharesIntoDynamic();
    // Typed arrays and URLs marshal IN without joining the round-trip
    // (JSON) set: an engine typed-array copy / an engine URL from href.
    if (t.kind === "bytes" || t.kind === "url") return true;
    // What a `() => void` function gave, as the value it is.
    if (t.kind === "voidValue") return true;
    // Checked-dynamic values deep-copy in (scr_jsval_from_dyn — data
    // kinds; a boxed function/handle/promise throws at runtime).
    if (t.kind === "dyn") return true;
    // Marshalable CLOSURES cross as host functions — a record carrying
    // methods (the service-registry entry: `{ label, load: () =>
    // Promise<any>, defaultFallback: (cfg) => any }`) lifts field by
    // field like any other.
    if (t.kind === "func") {
      return canMarshalTypedFuncIntoIsland(t, (id) => this.shapes.get(id), (id) => this.unions.get(id));
    }
    if (t.kind === "record") {
      const shape = this.shapes.get(t.shapeId);
      if (!shape) return false;
      // Recursive shapes reaching here answer FALSE: this branch is the
      // per-field island lift (jsval/bytes-bearing composites — the
      // JSON-safe ones already answered true through boundarySafe, where
      // a cyclic value throws the circular TypeError at the marshal), and
      // the lift helpers walk values with no circular guard — fencing the
      // TYPE is the honest answer.
      // Under --dynamic a record or tuple crosses as a lazy VIEW (unit H,
      // S115): a recursive shape lifts field by field on each read, so a
      // knot answers true; elsewhere the eager lift has no circular guard.
      if (visiting.has(t.shapeId)) return this.dynamic;
      if (shape.tuple && !this.dynamic) return false;
      visiting.add(t.shapeId);
      // An INDEX-SIGNATURE record lifts when its value slot does (dyn
      // included): declared fields write first, then the overflow keys.
      if (shape.indexValue && !this.jsvalLiftable(shape.indexValue, visiting, depth + 1)) return false;
      return shape.fields.every((f) => !isReservedField(shape, f.name) && this.jsvalLiftable(f.type, visiting, depth + 1));
    }
    if (t.kind === "array") return this.jsvalLiftable(t.elem, visiting, depth + 1);
    // A union crossing IN lifts arm by arm (a runtime tag switch — see
    // unionToJsvalHelper) when every arm does: unit arms become the
    // engine's own undefined/null (which is why bare undefined-armed
    // unions lift here despite being JSON-unsafe), the rest lift as
    // themselves. Arms never nest unions, so this terminates (recursive
    // knots pass through records, guarded above).
    if (t.kind === "union") {
      const def = this.unions.get(t.unionId);
      return !!def && def.arms.every((a) => isUnitType(a) || this.jsvalLiftable(a, visiting, depth + 1));
    }
    return false;
  },

  /** Does a typed RegExp cross into dynamic code BY REFERENCE — the one
   * dynamic world (an island RegExp is the dyn box holding the typed value
   * itself). Elsewhere (the checked-dynamic world) the engine gets a fresh
   * RegExp rebuilt from source and flags (islandRegexpOf). */
  regexSharesIntoDynamic(): boolean {
    return this.sharedDynamic;
  },

  /** A jsval-typed expression carrying `e`'s value into the island —
   * jsvalLiftable's constructive side. Primitives and JSON-safe composites
   * keep the jsMarshal deep copy; jsval-bearing records and arrays go
   * through interned per-type builder helpers (%jsin.*), so the operand is
   * always evaluated exactly once (as the helper's argument). */
  jsvalLiftExpr(e: IrExpr, loc: SrcLoc): IrExpr {
    if (e.type.kind === "jsval") return e;
    const forwarded = liftForwarded(this, e, loc);
    if (forwarded !== null) return forwarded;
    if (e.type.kind === "voidValue") return { kind: "jsMarshal", value: valueOfArm(this, e), type: JSVAL, loc };
    // A RegExp shares by reference: the island box of the SAME value
    // (identity and lastIndex shared, SEMANTICS.md S043's unit F1
    // amendment, as amended for shared RegExps).
    if (e.type.kind === "regex" && this.regexSharesIntoDynamic()) return { kind: "jsMarshal", value: e, type: JSVAL, loc };
    // Typed storage crosses as a live VIEW (unit H, SEMANTICS.md S115).
    if (e.type.kind === "array" || e.type.kind === "record") return viewOf(this, e, loc);
    if (e.type.kind === "union" && isTypedComposite(this, e.type)) {
      const helper = this.unionToJsvalHelper(e.type.unionId, loc);
      return { kind: "call", callee: helper, args: [e], type: JSVAL, loc };
    }
    if (this.boundarySafe(e.type)) {
      return { kind: "jsMarshal", value: e, type: JSVAL, loc };
    }
    // A promise shares by reference (a PromiseLike<void>'s promise arm).
    if (e.type.kind === "bytes" || e.type.kind === "url" || (e.type.kind === "promise" && e.type.inner.kind === "void")) {
      return { kind: "jsMarshal", value: e, type: JSVAL, loc };
    }
    // A symbol (an element of a fresh literal, GH #627): on the engine-free
    // one-world lanes its DK.SYMBOL box, by reference; elsewhere it has no
    // dynamic form and refuses by name.
    if (e.type.kind === "symbol") {
      if (this.sharedDynamic && !this.engine) return { kind: "jsMarshal", value: { kind: "dynFrom", value: e, type: DYN, loc }, type: JSVAL, loc };
      this.pushDiag(unsupportedDiag("SC1090", loc, boundaryIntoIslandMsg("symbol")));
      return { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: e, loc }], result: { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc }, type: JSVAL, loc };
    }
    if (e.type.kind === "union") {
      const helper = this.unionToJsvalHelper(e.type.unionId, loc);
      return { kind: "call", callee: helper, args: [e], type: JSVAL, loc };
    }
    // Checked-dynamic values and marshalable closures ride jsMarshal
    // directly (the checked-dynamic tree deep copy / the host-function wrap).
    if (e.type.kind === "func" && this.sharedDynamic) {
      const then = thenIntoDynamic(this, e, loc);
      if (then !== null) return then;
      const boxedFn = classFuncBox(this, e, loc);
      if (boxedFn !== null) return boxedFn;
      // A signature the host box cannot marshal: the all-dynamic adapter,
      // else a value that stops by name where it is produced.
      if (!this.engine && !canMarshalTypedFuncIntoIsland(e.type, (id) => this.shapes.get(id), (id) => this.unions.get(id))) {
        const dynBoxed = this.oneWorldDynFrom(e, null);
        if (dynBoxed) return dynBoxed;
        return classFuncBox(this, e, loc, true) ??
          fencedValue(this, { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc }, "SC1090", `a '${this.fmt(e.type)}' function crossing into dynamic code has no dynamic form yet [SC1090]`, loc);
      }
    }
    if (e.type.kind === "dyn" || e.type.kind === "func") {
      return { kind: "jsMarshal", value: e, type: JSVAL, loc };
    }
    // A class instance crosses as its live view (class-views.ts).
    if (this.sharedDynamic && viewableClass(this, e.type)) return classViewOf(this, e, loc);
    // An instance of a class whose own declaration did not compile (its
    // collection was deferred: Vue's VNode, a DOM-typed field): the class's
    // own diagnostics say why, and the crossing refuses by name. The value
    // is still evaluated (its effects), the slot gets a placeholder the
    // refused build never runs.
    if (e.type.kind === "object" && this.classes.get(e.type.className) === undefined) {
      this.flushDeferredClass(e.type.className);
      const name = e.type.className.replace(/^%m\d+\./, "").replace(/^%/, "");
      this.pushDiag(unsupportedDiag("SC1090", loc,
        `a '${name}' instance crossing into dynamic code, whose class does not compile here (its own diagnostics say why)`));
      return { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: e, loc }], result: { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc }, type: JSVAL, loc };
    }
    let why = "";
    if (e.type.kind === "object") {
      const info = this.classes.get(e.type.className);
      why = ` (class ${e.type.className}: ${!this.sharedDynamic ? "not the one-world lowering" : info === undefined ? "no class info" : info.decl === null ? "no declaration" : "a builtin-backed class"})`;
    }
    // A value the crossing's own check did not look at: a field of a viewed
    // record, at any depth.
    this.pushDiag(unsupportedDiag("SC1090", loc, `a '${this.fmt(e.type)}' inside a value crossing into dynamic code has no dynamic form yet${why}`));
    throw new PoisonError();
  },

  /** Interned `%jsin.union.<n>(u)` — the runtime tag switch marshaling a
   * union value INTO the island: unit arms become the engine's own
   * undefined/null (JS-exact — `{ instructions: undefined }` crossing in
   * has the property present and undefined, exactly what the source
   * spells), every other arm narrows and lifts as itself (strings by
   * value, JSON-safe composites as deep copies, typed arrays as engine
   * typed-array copies, URLs as engine URL instances). Caller must have
   * checked jsvalLiftable. */
  unionToJsvalHelper(unionId: string, loc: SrcLoc): string {
    const key = `union:${unionId}`;
    const existing = this.jsinHelpers.get(key);
    if (existing) return existing;
    const def = this.unions.get(unionId);
    if (!def) throw new Error(`lowerer bug: jsval lift of unknown union ${unionId}`);
    const name = `%jsin.union.${this.jsinHelpers.size}`;
    this.jsinHelpers.set(key, name);
    const fromT: IrType = { kind: "union", unionId };
    const u: IrExpr = { kind: "varRef", localId: "u.0", type: fromT, loc };
    const body: IrStmt[] = [];
    def.arms.forEach((arm, i) => {
      const cond: IrExpr = { kind: "unionIsTag", unionId, tag: i, negated: false, value: u, type: BOOL, loc };
      const value: IrExpr = isUnitType(arm)
        ? { kind: "jsOp", op: arm.kind === "undefinedT" ? "undefLit" : "nullLit", args: [], type: JSVAL, loc }
        : this.jsvalLiftExpr({ kind: "unionNarrow", unionId, tag: i, value: u, type: arm, loc }, loc);
      body.push({ kind: "if", cond, then: [{ kind: "return", value, loc }], else_: null, loc });
    });
    // Unreachable when tags are exhaustive (they are, by construction);
    // satisfies the all-paths-return rule and keeps a corrupted tag loud.
    // On the WasmGC lanes the one tag left is the slot's undefined.
    body.push({ kind: "return", value: { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc }, loc });
    this.liftedFns.push({
      name,
      params: [{ localId: "u.0", name: "u", type: fromT }],
      returnType: JSVAL,
      locals: [{ id: "u.0", name: "u", type: fromT, mutable: true }],
      body,
      loc,
    });
    return name;
  },

  /** Interned `%jsin.rec.<n>(r)` — builds an island OBJECT from a
   * jsval-bearing record: marshaled key strings, each field lifted through
   * jsvalLiftExpr (jsval fields pass as handles, JSON-safe fields deep-copy,
   * nested composites recurse through their own helpers). Caller must have
   * checked jsvalLiftable. */
  recordToJsvalHelper(shapeId: string, loc: SrcLoc): string {
    const key = `rec:${shapeId}`;
    const existing = this.jsinHelpers.get(key);
    if (existing) return existing;
    const shape = this.shapes.get(shapeId);
    if (!shape) throw new Error(`lowerer bug: jsval lift of unknown shape ${shapeId}`);
    const name = `%jsin.rec.${this.jsinHelpers.size}`;
    this.jsinHelpers.set(key, name);
    const recT: IrType = { kind: "record", shapeId };
    const r: IrExpr = { kind: "varRef", localId: "r.0", type: recT, loc };
    const args: IrExpr[] = [];
    for (const f of shape.fields) {
      args.push({
        kind: "jsMarshal",
        value: { kind: "strLit", value: f.name, type: STRING, loc },
        type: JSVAL,
        loc,
      });
      args.push(
        this.jsvalLiftExpr(
          { kind: "recordGet", obj: r, shapeId, field: f.name, type: f.type, loc },
          loc,
        ),
      );
    }
    const lit: IrExpr = { kind: "jsOp", op: "objLit", args, type: JSVAL, loc };
    if (!shape.indexValue) {
      this.liftedFns.push({
        name,
        params: [{ localId: "r.0", name: "r", type: recT }],
        returnType: JSVAL,
        locals: [{ id: "r.0", name: "r", type: recT, mutable: true }],
        body: [{ kind: "return", value: lit, loc }],
        loc,
      });
      return name;
    }
    // An INDEX-SIGNATURE shape: the declared pairs build the object, then
    // the overflow map's live keys append in JS own-key order (setIdx —
    // runtime keys have no property-name literal).
    const iv = shape.indexValue;
    const f64: IrType = { kind: "f64" };
    const ksT = arrayOf(STRING);
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const num = (value: number): IrExpr => ({ kind: "numLit", value, type: f64, loc });
    const kRef = ref("k.0", STRING);
    if (orderedShape(this, shapeId) !== null) {
      // GH #227: a hybrid's own keys in Node's order — every declared field
      // (the fast path), each one the order lists, and the added keys merged.
      const setIdx = (key: IrExpr, value: IrExpr): IrStmt => ({
        kind: "exprStmt",
        expr: { kind: "jsOp", op: "setIdx", args: [ref("out.0", JSVAL), { kind: "jsMarshal", value: key, type: JSVAL, loc }, value], type: VOID, loc },
        loc,
      });
      const fieldSet = (f: { name: string; type: IrType }): IrStmt =>
        setIdx({ kind: "strLit", value: f.name, type: STRING, loc }, this.jsvalLiftExpr({ kind: "recordGet", obj: r, shapeId, field: f.name, type: f.type, loc }, loc));
      const ordLocals: IrLocal[] = [];
      const walk = orderedFieldStmts(this, r, shapeId, shape.fields.map(fieldSet), (f) => [fieldSet(f)], (lname, type) => {
        const id = `${lname.slice(1)}.0`;
        ordLocals.push({ id, name: lname.slice(1), type, mutable: true });
        return id;
      }, loc, (key) => [setIdx(key, this.jsvalLiftExpr({ kind: "recordKeyGet", obj: r, shapeId, key, overflowOnly: true, type: iv, loc }, loc))]);
      this.liftedFns.push({
        name,
        params: [{ localId: "r.0", name: "r", type: recT }],
        returnType: JSVAL,
        locals: [{ id: "r.0", name: "r", type: recT, mutable: true }, { id: "out.0", name: "out", type: JSVAL, mutable: false }, ...ordLocals],
        body: [
          { kind: "varDecl", localId: "out.0", init: { kind: "jsOp", op: "objLit", args: [], type: JSVAL, loc }, loc },
          ...walk,
          { kind: "return", value: ref("out.0", JSVAL), loc },
        ],
        loc,
      });
      return name;
    }
    this.liftedFns.push({
      name,
      params: [{ localId: "r.0", name: "r", type: recT }],
      returnType: JSVAL,
      locals: [
        { id: "r.0", name: "r", type: recT, mutable: true },
        { id: "out.0", name: "out", type: JSVAL, mutable: false },
        { id: "ks.0", name: "ks", type: ksT, mutable: false },
        { id: "i.0", name: "i", type: f64, mutable: true },
        { id: "k.0", name: "k", type: STRING, mutable: false },
      ],
      body: [
        { kind: "varDecl", localId: "out.0", init: lit, loc },
        { kind: "varDecl", localId: "ks.0", init: { kind: "recordOvfKeys", obj: r, shapeId, type: ksT, loc }, loc },
        {
          kind: "for",
          init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
          cond: {
            kind: "bin",
            op: "<",
            left: ref("i.0", f64),
            right: { kind: "arrIntrinsic", method: "length", receiver: ref("ks.0", ksT), args: [], type: f64, loc },
            type: BOOL,
            loc,
          },
          update: { kind: "assign", localId: "i.0", value: { kind: "bin", op: "+", left: ref("i.0", f64), right: num(1), type: f64, loc }, loc },
          body: [
            { kind: "varDecl", localId: "k.0", init: { kind: "arrayGet", arr: ref("ks.0", ksT), index: ref("i.0", f64), type: STRING, loc }, loc },
            {
              kind: "exprStmt",
              expr: {
                kind: "jsOp",
                op: "setIdx",
                args: [
                  ref("out.0", JSVAL),
                  { kind: "jsMarshal", value: kRef, type: JSVAL, loc },
                  this.jsvalLiftExpr({ kind: "recordKeyGet", obj: r, shapeId, key: kRef, overflowOnly: true, type: iv, loc }, loc),
                ],
                type: VOID,
                loc,
              },
              loc,
            },
          ],
          loc,
        },
        { kind: "return", value: ref("out.0", JSVAL), loc },
      ],
      loc,
    });
    return name;
  },

  /** Interned `%jsin.arr.<n>(a)` — builds ONE island ARRAY from a native
   * array whose elements lift: out = []; for (...) out[i] = lift(a[i]);
   * return out. The index marshals by value like any number. Caller must
   * have checked jsvalLiftable of the element. */
  arrayToJsvalHelper(elem: IrType, loc: SrcLoc): string {
    const key = `arr:${typeKey(elem)}`;
    const existing = this.jsinHelpers.get(key);
    if (existing) return existing;
    const name = `%jsin.arr.${this.jsinHelpers.size}`;
    this.jsinHelpers.set(key, name);
    const arrT: IrType = { kind: "array", elem };
    const f64: IrType = { kind: "f64" };
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const num = (value: number): IrExpr => ({ kind: "numLit", value, type: f64, loc });
    this.liftedFns.push({
      name,
      params: [{ localId: "a.0", name: "a", type: arrT }],
      returnType: JSVAL,
      locals: [
        { id: "a.0", name: "a", type: arrT, mutable: true },
        { id: "out.0", name: "out", type: JSVAL, mutable: false },
        { id: "n.0", name: "n", type: f64, mutable: false },
        { id: "i.0", name: "i", type: f64, mutable: true },
      ],
      body: [
        { kind: "varDecl", localId: "out.0", init: { kind: "jsOp", op: "arrLit", args: [], type: JSVAL, loc }, loc },
        {
          kind: "varDecl",
          localId: "n.0",
          init: { kind: "arrIntrinsic", method: "length", receiver: ref("a.0", arrT), args: [], type: f64, loc },
          loc,
        },
        {
          kind: "for",
          init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
          cond: { kind: "bin", op: "<", left: ref("i.0", f64), right: ref("n.0", f64), type: BOOL, loc },
          update: {
            kind: "assign",
            localId: "i.0",
            value: { kind: "bin", op: "+", left: ref("i.0", f64), right: num(1), type: f64, loc },
            loc,
          },
          body: [
            {
              kind: "exprStmt",
              expr: {
                kind: "jsOp",
                op: "setIdx",
                args: [
                  ref("out.0", JSVAL),
                  { kind: "jsMarshal", value: ref("i.0", f64), type: JSVAL, loc },
                  this.jsvalLiftExpr(
                    { kind: "arrayGet", arr: ref("a.0", arrT), index: ref("i.0", f64), type: elem, loc },
                    loc,
                  ),
                ],
                type: { kind: "void" },
                loc,
              },
              loc,
            },
          ],
          loc,
        },
        { kind: "return", value: ref("out.0", JSVAL), loc },
      ],
      loc,
    });
    return name;
  },

  /** Interned `%jsin.elems.<n>(a)` — a NATIVE array of island handles from
   * a native array whose elements lift: the `any[]`-slot coercion (each
   * element becomes one island value; the array stays static). Null when
   * the element doesn't lift. */
  arrayToJsvalArrayHelper(fromElem: IrType, loc: SrcLoc): string | null {
    if (fromElem.kind === "jsval" || !this.jsvalLiftable(fromElem)) return null;
    const key = `elems:${typeKey(fromElem)}`;
    const existing = this.jsinHelpers.get(key);
    if (existing) return existing;
    const name = `%jsin.elems.${this.jsinHelpers.size}`;
    this.jsinHelpers.set(key, name);
    const arrT: IrType = { kind: "array", elem: fromElem };
    const outT: IrType = { kind: "array", elem: JSVAL };
    const f64: IrType = { kind: "f64" };
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const num = (value: number): IrExpr => ({ kind: "numLit", value, type: f64, loc });
    this.liftedFns.push({
      name,
      params: [{ localId: "a.0", name: "a", type: arrT }],
      returnType: outT,
      locals: [
        { id: "a.0", name: "a", type: arrT, mutable: true },
        { id: "out.0", name: "out", type: outT, mutable: false },
        { id: "n.0", name: "n", type: f64, mutable: false },
        { id: "i.0", name: "i", type: f64, mutable: true },
      ],
      body: [
        { kind: "varDecl", localId: "out.0", init: { kind: "arrayLit", elems: [], type: outT, loc }, loc },
        {
          kind: "varDecl",
          localId: "n.0",
          init: { kind: "arrIntrinsic", method: "length", receiver: ref("a.0", arrT), args: [], type: f64, loc },
          loc,
        },
        {
          kind: "for",
          init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
          cond: { kind: "bin", op: "<", left: ref("i.0", f64), right: ref("n.0", f64), type: BOOL, loc },
          update: {
            kind: "assign",
            localId: "i.0",
            value: { kind: "bin", op: "+", left: ref("i.0", f64), right: num(1), type: f64, loc },
            loc,
          },
          body: [
            {
              kind: "exprStmt",
              expr: {
                kind: "arrIntrinsic",
                method: "push",
                receiver: ref("out.0", outT),
                args: [
                  this.jsvalLiftExpr(
                    { kind: "arrayGet", arr: ref("a.0", arrT), index: ref("i.0", f64), type: fromElem, loc },
                    loc,
                  ),
                ],
                type: f64,
                loc,
              },
              loc,
            },
          ],
          loc,
        },
        { kind: "return", value: ref("out.0", outT), loc },
      ],
      loc,
    });
    return name;
  },

  /** S125 A4: dynboxClosure (width-instances.ts) for callers outside it. */
  dynbox(e: IrExpr): IrExpr {
    return dynboxClosure(this, e);
  },

  /** A read of a `const` binding whose initializer is a capture-free
   * function literal, crossing into dynamic code: the literal's closure
   * itself, so its dynamic-arm parameters and result are the boxed
   * function's (deepseek's `const collect = (v, prev = []) => …` handed to
   * commander's `.option`). Null otherwise. */
  constLambdaClosure(e: IrExpr, node: ts.Node): IrExpr | null {
    if (e.kind !== "varRef" || this.dynArmSites.size === 0) return null;
    let n: ts.Node = node;
    while (ts.isParenthesizedExpression(n)) n = n.expression;
    if (!ts.isIdentifier(n)) return null;
    const sym = this.checker.getSymbolAtLocation(n);
    const d = sym !== undefined ? this.checker.valueDeclarationOf(sym) : undefined;
    if (d === undefined || !ts.isVariableDeclaration(d) || d.initializer === undefined) return null;
    if (!ts.isVariableDeclarationList(d.parent) || (d.parent.flags & ts.NodeFlags.Const) === 0) return null;
    let init: ts.Node = d.initializer;
    while (ts.isParenthesizedExpression(init)) init = init.expression;
    const lam = this.lambdaClosures.get(init);
    return lam !== undefined && lam.kind === "closure" ? literalAgain(lam, e) : null;
  },

  jsvalIn(e0: IrExpr, node: ts.Node): IrExpr {
    // S125 A4: a declared function boxed into dynamic code boxes its boxed
    // instance (dynboxClosure) where its parameters are dynamic-arm slots.
    const e = dynboxClosure(this, this.constLambdaClosure(e0, node) ?? e0);
    this.lastHostShallow = false;
    const fresh = this.dynamic && e.type.kind === "func" ? this.checkHostFunctionCopies(node, e.type) : true;
    const shallow = this.lastHostShallow;
    // A value that provably makes a Buffer crosses as one (GH #138).
    const out = flagProvableBuffer(this, node, jsvalIn(this, e, node));
    if (e.type.kind === "func" && out.kind === "jsMarshal") {
      // Unit U4: whether the function value owns `prototype` (a method or
      // an arrow read off a record does not: `new` on one throws).
      const k = fnProtoOfValueNode(this, node);
      if (k !== null) {
        (out as { fnProto?: number }).fnProto = k;
        // the checked-dynamic box inside it builds the FUNC (its fnProto
        // is what the emitter reads)
        const inner = (out as { value?: IrExpr }).value;
        if (inner !== undefined && inner.kind === "dynFrom") (inner as { fnProto?: number }).fnProto = k;
      }
    }
    if (e.type.kind === "func" && fresh) this.checkedHostMarshals.add(out);
    if (e.type.kind === "func" && shallow) this.shallowHostMarshals.add(out);
    return out;
  },
} satisfies ThisType<Lowerer> & PartMethods;

declare module "../lowerer.js" {
  interface Lowerer {
    viewLeavesLiftable: (typeof lwJsvalPart)["viewLeavesLiftable"];
    jsvalLiftable: (typeof lwJsvalPart)["jsvalLiftable"];
    regexSharesIntoDynamic: (typeof lwJsvalPart)["regexSharesIntoDynamic"];
    jsvalLiftExpr: (typeof lwJsvalPart)["jsvalLiftExpr"];
    unionToJsvalHelper: (typeof lwJsvalPart)["unionToJsvalHelper"];
    recordToJsvalHelper: (typeof lwJsvalPart)["recordToJsvalHelper"];
    arrayToJsvalHelper: (typeof lwJsvalPart)["arrayToJsvalHelper"];
    arrayToJsvalArrayHelper: (typeof lwJsvalPart)["arrayToJsvalArrayHelper"];
    dynbox: (typeof lwJsvalPart)["dynbox"];
    constLambdaClosure: (typeof lwJsvalPart)["constLambdaClosure"];
    jsvalIn: (typeof lwJsvalPart)["jsvalIn"];
  }
}
