/* Narrowing `filter` calls (a type-guard callback narrows the result), and
 * whether a value carries a record shape's fields. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  F64,
  IrExpr,
  IrLocal,
  IrParam,
  IrStmt,
  IrType,
  REF_TRUTHY_KINDS,
  SrcLoc,
  arrayOf,
  funcOf,
  isUnitType,
  shapeHasAccessorSlots,
  typeEquals,
} from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { typeKey } from "../../../ir/nodes.js";
import { holeFencedCall } from "../exprs/holes.js";
import { presentAt } from "../containers/loop-builders.js";

/** Does a value of type `t` (a class instance or a plain record) carry
 * every field of record shape `shapeId`, each with exactly its type — and
 * does the shape hold data only (no methods, accessors, index signature
 * or tuple positions)? */
export function carriesFields(L: Lowerer, t: IrType, shapeId: string): boolean {
  const target = L.shapes.get(shapeId);
  if (!target || target.tuple) return false;
  if (target.indexValue) {
    // (paperclip's managed-agent helpers: a hybrid `{ id?: string; [key:
    // string]: unknown }` into `Record<string, unknown>` — a pure
    // index-signature target over an `unknown` value holds every key the
    // source has, declared or added, so the body reads the caller's record)
    if (target.fields.length > 0 || target.indexValue.kind !== "dyn" || t.kind !== "record") return false;
    const src = L.shapes.get(t.shapeId);
    return src !== undefined && !src.tuple && src.indexValue?.kind === "dyn" && !shapeHasAccessorSlots(src);
  }
  if (target.fields.some((f) => f.name.startsWith("%"))) return false;
  if (t.kind === "object") {
    const cls = L.classes.get(t.className);
    if (!cls || cls.def.runtime) return false;
    return target.fields.every((f) => {
      // S125 share-vs-copy (paperclip's API client into an interface with
      // methods): a function member is carried by a METHOD of the class
      // (own or inherited) of exactly that signature — the instance's body
      // calls the class method directly.
      if (f.type.kind === "func") return classCarriesMethod(L, t.className, f.name, f.type);
      const ft = cls.fields.get(f.name);
      return ft !== undefined && typeEquals(ft, f.type);
    });
  }
  if (t.kind === "record") {
    const src = L.shapes.get(t.shapeId);
    // (a hybrid source carries its declared fields like any record: the
    // paperclip config handed to a `Pick<PaperclipConfig, "secrets">`)
    if (!src || src.tuple || shapeHasAccessorSlots(src)) return false;
    return target.fields.every((f) => {
      const sf = src.fields.find((x) => x.name === f.name);
      return sf !== undefined && typeEquals(sf.type, f.type);
    });
  }
  return false;
}

/** Does class `className` (or a base) declare a method `name` whose
 * required parameters and result are exactly `fn`'s? */
function classCarriesMethod(L: Lowerer, className: string, name: string, fn: IrType & { kind: "func" }): boolean {
  let c = L.classes.get(className);
  while (c !== undefined) {
    const m = c.methods.get(name);
    if (m !== undefined) {
      if (m.abstract === true || m.async === true || m.gen !== undefined) return false;
      if (m.params.length !== fn.params.length || !m.params.every((p, i) => p.mode === "required" && typeEquals(p.type, fn.params[i]!))) return false;
      return typeEquals(m.ret, fn.ret);
    }
    if (c.fields.has(name)) return false;
    c = c.base ?? undefined;
  }
  return false;
}

/** NARROWING `a.filter(...)` — the two callback forms whose result the
   * checker types as a NARROWER array than the receiver:
   *
   *   xs.filter((x) => x !== undefined)   // TS-inferred type predicate
   *   xs.filter(Boolean)                  // BooleanConstructor overload
   *
   *   xs.filter((x, i): x is T => …)      // hand-written type predicate
   *
   * The narrowed element must be a SINGLE arm of the receiver's union:
   * each retained element re-tags through unionNarrow in the synthesized
   * loop, which is tag-CHECKED (S122). An inferred predicate and `Boolean`
   * (a truthy value is never the undefined/null arm) are proofs, so the
   * check never fires for them. A hand-written `x is T` is an assertion
   * TypeScript trusts unchecked: an honest one is Node-exact, and a lying
   * one (true for a value of another arm) stops by name with SC1100 at
   * that element's retention, where Node keeps the value in an array typed
   * `T[]` (SEMANTICS.md S122). A multi-arm target would need the
   * union-to-union re-tag that doesn't exist (fenced with the
   * annotate-the-callback escape). Null hands non-narrowing filters to the
   * generic HOF path. */
  export function lowerFilterNarrowCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    if (access.name.text !== "filter") return null;
    if (L.chainBlocked(access, call)) return null;
    const receiverIr = L.mapTypeOf(L.typeOf(access.expression));
    if (receiverIr?.kind !== "array") return null;
    if (!L.isStdlibMember(access)) return null;
    if (call.arguments.length !== 1) return null; // the generic path's arity fence
    const elem = receiverIr.elem;
    const argNode = call.arguments[0]!;
    const loc = locOf(call);

    const isBooleanArg =
      ts.isIdentifier(argNode) &&
      argNode.text === "Boolean" &&
      L.isStdlibSymbol(L.resolveValueSymbol(argNode) ?? undefined);

    // The checker's verdict on the call: filter(Boolean) and predicate
    // callbacks type the result element NARROWER than the receiver's.
    const callT = L.typeOf(call);
    const resultIr = L.mapTypeOf(callT);
    let outElem = resultIr?.kind === "array" ? resultIr.elem : null;
    if (outElem !== null && !typeEquals(outElem, elem)) {
      // An annotation pinning the receiver's own element type opts OUT of
      // the narrowing (`const kept: (Hit | undefined)[] = xs.filter(...)`):
      // tsc allows the covariant assignment, and the wide result is what
      // the desugared loop produces — the pre-predicate behavior, kept.
      const ctxIr = L.mapTypeOf(L.checker.getContextualType(call) ?? callT);
      if (ctxIr?.kind === "array" && typeEquals(ctxIr.elem, elem)) outElem = elem;
    }
    // (S125 (a): inside a per-call-site instance whose array-of-record
    // parameter is bound to the caller's wider elements, the checker still
    // types the result by the declared element — a width difference, not a
    // narrowing: the generic path keeps the receiver's elements)
    if (outElem !== null && outElem.kind === "record" && elem.kind === "record" && !typeEquals(outElem, elem) &&
        L.implicitParamTypes !== null && carriesFields(L, elem, outElem.shapeId)) outElem = elem;
    const narrowed = outElem !== null && !typeEquals(outElem, elem);
    if (!narrowed && !isBooleanArg) return null;

    const annotateEscape =
      "keep the receiver's element type instead — annotate the callback's return ': boolean' " +
      "(the checker then skips the predicate) or annotate the result with the receiver's own " +
      "element type — and narrow the elements after";
    let tag: number | null = null;
    if (narrowed) {
      if (outElem === null || elem.kind !== "union") {
        L.badType(call, callT); // defensive: a narrowed non-union receiver
      }
      tag = L.armTag(elem.unionId, outElem);
      if (tag < 0) {
        L.unsupported(
          "SC1090",
          call,
          `'.filter' narrowing '${L.fmt(elem)}' elements to the multi-arm '${L.fmt(outElem)}' ` +
            `(only a SINGLE arm re-tags — ${annotateEscape})`,
        );
      }
    }

    if (isBooleanArg) {
      // ToBoolean must be answerable per element (dyn/caught arms are not).
      if (elem.kind === "union") L.requireTruthyUnion(elem.unionId, argNode);
      if (elem.kind === "dyn" || elem.kind === "jsval" || elem.kind === "void" || isUnitType(elem)) {
        L.badType(argNode, L.typeOf(argNode));
      }
      // The per-value ToBoolean kinds (ensureBool's): a bool is its own
      // test, objects are always truthy. Any other kind (a caught value)
      // refuses here by its element type.
      const answerable = elem.kind === "bool" || elem.kind === "f64" || elem.kind === "string" ||
        elem.kind === "bigint" || elem.kind === "union" || REF_TRUTHY_KINDS.has(elem.kind);
      if (!answerable) {
        L.unsupported(
          "SC1090",
          argNode,
          `'.filter(Boolean)' on '${L.fmt(elem)}'-element arrays (no per-element ToBoolean for ` +
            `'${L.fmt(elem)}' — test the elements in a loop)`,
        );
      }
      const receiver = L.lowerExpr(access.expression);
      // No hole fence: a hole reads as its slot's undefined, which is
      // falsy and dropped, as Node's filter skips it.
      const helper = filterNarrowHelper(L, "truthy", elem, outElem ?? elem, tag, loc, 0, argNode);
      return { kind: "call", callee: helper, args: [receiver], type: arrayOf(outElem ?? elem), loc };
    }

    // A type-predicate callback: inline, inferred or written, or a value
    // (`xs.filter(isStr)`). It declares any prefix of (value, index,
    // array), as the generic HOF path's callbacks do, and is called with
    // exactly that many arguments. Holes are fenced (S119): Node never
    // calls the predicate for one, and a predicate may answer true for
    // undefined or count its calls.
    // The receiver evaluates FIRST, in the enclosing function, like JS.
    const receiver = L.lowerExpr(access.expression);
    const fnArg = L.lowerExpr(argNode);
    const arrT = arrayOf(elem);
    const fnT = fnArg.type;
    if (
      fnT.kind !== "func" ||
      fnT.params.length < 1 ||
      fnT.params.length > 3 ||
      !fnT.params.every((p, i) => typeEquals(p, [elem, F64, arrT][i]!)) ||
      fnT.ret.kind !== "bool"
    ) {
      L.badType(argNode, L.typeOf(argNode));
    }
    const helper = filterNarrowHelper(L, "callback", elem, outElem!, tag, loc, fnT.params.length, argNode);
    return holeFencedCall(
      L,
      { kind: "call", callee: helper, args: [receiver, fnArg], type: arrayOf(outElem!), loc },
      "Array.prototype.filter",
      loc,
    );
  }

/** Interned synthetic loop for one narrowing/truthy filter combo — the
   * filter twin of arrayHofHelper, with the retained element re-tagged
   * (unionNarrow) when the output arm is narrower than the element union:
   *
   *   out = []; n = a.length;
   *   for (i = 0; i < n; i++)
   *     if (i < a.length) { v = a[i]; if (<test>) out.push(narrow(v)); }
   *   return out;
   *
   * <test> is f(v, i, a) (its first `arity` arguments) for the predicate
   * form and ToBoolean(v) for Boolean — ensureBool's, so a bool element
   * is its own test (toBool takes no bool operand) and an element kind
   * with no ToBoolean refuses at `node`, the `Boolean` argument. `i < a.length` is the HOF loops'
   * HasProperty test (presentAt): a callback that shrinks the array is not
   * called for the indices it removed. The re-tag is tag-checked: a
   * predicate that answered true for another arm stops by name (S122). */
  function filterNarrowHelper(L: Lowerer, test: "callback" | "truthy",
    elem: IrType,
    outElem: IrType,
    tag: number | null,
    loc: SrcLoc,
    arity: number,
    node: ts.Expression,): string {
    const key = `filterNarrow:${test}:${typeKey(elem)}:${typeKey(outElem)}:${arity}`;
    const existing = L.arrHofHelpers.get(key);
    if (existing) return existing;

    const arrT = arrayOf(elem);
    const outT = arrayOf(outElem);
    const fnT = funcOf([elem, F64, arrT].slice(0, arity), BOOL);
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const v = ref("v.0", elem);
    // Built before the helper is interned: a refusal leaves no name behind.
    const cond: IrExpr =
      test === "callback"
        ? { kind: "callValue", callee: ref("f.0", fnT), args: [v, ref("i.0", F64), ref("a.0", arrT)].slice(0, arity), type: BOOL, loc }
        : L.ensureBool(v, node);
    const name = `%arr.filterNarrow.${L.arrHofHelpers.size}`;
    L.arrHofHelpers.set(key, name);
    const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
    const locals: IrLocal[] = [
      { id: "a.0", name: "a", type: arrT, mutable: true },
      ...(test === "callback" ? [{ id: "f.0", name: "f", type: fnT, mutable: true } as IrLocal] : []),
      { id: "n.0", name: "n", type: F64, mutable: false },
      { id: "i.0", name: "i", type: F64, mutable: true },
      { id: "out.0", name: "out", type: outT, mutable: false },
      { id: "v.0", name: "v", type: elem, mutable: false },
    ];
    const params: IrParam[] = [
      { localId: "a.0", name: "a", type: arrT },
      ...(test === "callback" ? [{ localId: "f.0", name: "f", type: fnT }] : []),
    ];
    const kept: IrExpr =
      tag !== null && elem.kind === "union"
        ? { kind: "unionNarrow", unionId: elem.unionId, tag, value: v, type: outElem, loc }
        : v;
    const body: IrStmt[] = [
      { kind: "varDecl", localId: "out.0", init: { kind: "arrayLit", elems: [], type: outT, loc }, loc },
      {
        kind: "varDecl",
        localId: "n.0",
        init: { kind: "arrIntrinsic", method: "length", receiver: ref("a.0", arrT), args: [], type: F64, loc },
        loc,
      },
      {
        kind: "for",
        init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
        cond: { kind: "bin", op: "<", left: ref("i.0", F64), right: ref("n.0", F64), type: BOOL, loc },
        update: {
          kind: "assign",
          localId: "i.0",
          value: { kind: "bin", op: "+", left: ref("i.0", F64), right: num(1), type: F64, loc },
          loc,
        },
        body: [presentAt(arrT, loc, ref("i.0", F64), [
          {
            kind: "varDecl",
            localId: "v.0",
            init: { kind: "arrayGet", arr: ref("a.0", arrT), index: ref("i.0", F64), type: elem, loc },
            loc,
          },
          {
            kind: "if",
            cond,
            then: [
              {
                kind: "exprStmt",
                expr: {
                  kind: "arrIntrinsic",
                  method: "push",
                  receiver: ref("out.0", outT),
                  args: [kept],
                  type: F64,
                  loc,
                },
                loc,
              },
            ],
            else_: null,
            loc,
          },
        ])],
        loc,
      },
      { kind: "return", value: ref("out.0", outT), loc },
    ];
    L.liftedFns.push({ name, params, returnType: outT, locals, body, loc });
    return name;
  }
