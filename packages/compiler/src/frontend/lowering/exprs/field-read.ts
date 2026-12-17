/* Field reads, union-typed property reads and union keyed reads. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  ARRAYBUFFER_T,
  BOOL,
  DYN,
  F64,
  IrExpr,
  IrType,
  JSVAL,
  STRING,
  SrcLoc,
  UNDEFINED_T,
  isUnitType,
  typeEquals,
  typeKey,
  unionFuncSetArmsOk,
} from "../../../ir/nodes.js";
import { classViewOf, viewableClass } from "../class-views.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { NARROW_FIRST } from "../surfaces/syntax.js";
import { classUnionMember, overOnce } from "../lower-class-unions.js";
import { lowerTupleLength } from "../tuple-length.js";
import { npmStaticPackageOfPath } from "../../npm-static.js";
import { findGenericMethodOn } from "../classes/hierarchy.js";
import { objLitGenericFnInfoOf, objLitGenericFnNodeOf, requireObjLitGenericReceiver } from "../calls/generic-fn-bindings.js";
import { isGenericCallableMemberType } from "../../types/record-type.js";
import { recordKeyResultOk, checkedDynKeyGet } from "./keyed-reads.js";
import { arrayUnionLength, arrayUnionOf } from "./array-union.js";
import { chainGuardedByQuestionDot, insideHandledChain } from "./optional-chain.js";
import { assertedRecvGuardFor, unitArmFence } from "./narrowing.js";

/** `this.<m>` as the whole initializer of a field of a class in a compiled
 * npm package's JavaScript (drizzle's `$default = this.$defaultFn`). */
export function isPackageAliasFieldInit(expr: ts.PropertyAccessExpression): boolean {
  if (expr.expression.kind !== ts.SyntaxKind.ThisKeyword) return false;
  let top: ts.Node = expr;
  while (ts.isParenthesizedExpression(top.parent)) top = top.parent;
  const p = top.parent;
  if (!ts.isPropertyDeclaration(p) || p.initializer !== top) return false;
  const sf = expr.getSourceFile();
  return isJsSourceFile(sf) && npmStaticPackageOfPath(sf.fileName) !== null;
}

/** Field read `obj.f` on class-instance and record receivers, through the
   * shared FieldTarget union (fieldGet / recordGet). Bound method references
   * on classes are rejected specifically; func-typed record fields are
   * ordinary closure values, so bare references to them work (unlike class
   * methods, which have no bound-value form). */
  export function lowerFieldRead(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
    const target = L.fieldTarget(expr);
    if (target) return L.fieldGetExpr(target, locOf(expr), expr);
    if (expr.questionDotToken) return null;
    const receiverIr = L.mapTypeOf(L.typeOf(expr.expression));
    if (
      receiverIr?.kind === "object" &&
      (L.findMethodOn(L.classes.get(receiverIr.className) ?? null, expr.name.text) ||
        findGenericMethodOn(L, L.classes.get(receiverIr.className) ?? null, expr.name.text))
    ) {
      // One world, exactly drizzle's method ALIAS field (`$default =
      // this.$defaultFn` in a compiled package's JavaScript class): the
      // method read through the instance's view, whose `this` is the call's
      // own (S115 (iv), a fresh function per read). Every other method read
      // as a value keeps the refusal.
      if (L.sharedDynamic && !L.engine && viewableClass(L, receiverIr) !== null && isPackageAliasFieldInit(expr)) {
        const recv = L.lowerExpr(expr.expression);
        const view = classViewOf(L, recv, locOf(expr));
        return { kind: "jsOp", op: "getProp", name: expr.name.text, args: [view], type: JSVAL, loc: locOf(expr) } as IrExpr;
      }
      L.unsupported("SC1090", expr, `bound method references (call '${expr.name.text}' directly)`);
    }
    // An object-literal GENERIC method as a VALUE (`o.m` — the member is
    // excluded from the record shape): the pinned-value rule verbatim when
    // the receiver is the defining literal's own const binding (the value
    // is the pinned instance's closure — no `this` exists); anything else
    // fences by name inside the helpers.
    {
      const propSym = L.checker.getPropertyOfType(L.typeOf(expr.expression), expr.name.text);
      if (
        receiverIr?.kind !== "object" && propSym &&
        isGenericCallableMemberType(L.checker.getTypeOfSymbol(propSym), L.checker) &&
        // CLASS members keep the class-path fences (a poisoned class's own
        // diagnostics, the bound-method fence above).
        !L.checker.declarationsOf(propSym).some(
          (d) => d.parent !== undefined && (ts.isClassDeclaration(d.parent) || ts.isClassExpression(d.parent)),
        )
      ) {
        const found = objLitGenericFnNodeOf(L, propSym);
        if (!found) {
          L.unsupported(
            "SC1090",
            expr,
            `the generic method '${expr.name.text}' as a value with no defining object literal (only methods declared with a body in an object literal compile)`,
          );
        }
        requireObjLitGenericReceiver(L, expr, expr.expression, found.literal, expr.name.text);
        return L.lowerGenericFnValue(expr, objLitGenericFnInfoOf(L, expr, expr.name.text, found));
      }
    }
    // Dot access to an UNDECLARED key of an index-signature shape
    // (`bag.count` on `Record<string, number>`): tsc allows it without
    // noPropertyAccessFromIndexSignature, but the bracket spelling is the
    // canonical index-signature form here — point at it.
    if (receiverIr?.kind === "record") {
      const shape = L.shapes.get(receiverIr.shapeId);
      if (shape?.indexValue && !shape.fields.some((f) => f.name === expr.name.text)) {
        L.unsupported(
          "SC1090",
          expr,
          `dot access to index-signature keys (spell it r["${expr.name.text}"] — brackets are the index-signature form)`,
        );
      }
    }
    // `t.length` on a tuple: the arity CONSTANT, the receiver evaluated
    // whenever its evaluation could be observed (tuple-length.ts).
    if (receiverIr?.kind === "record" && expr.name.text === "length") {
      const shape = L.shapes.get(receiverIr.shapeId);
      if (shape?.tuple) return lowerTupleLength(L, expr, shape.fields.length);
    }
    return null;
  }

/** Shared-field read `r.f` on a UNION receiver: supported exactly when
   * every arm is a record/class possessing the field with ONE shared IR
   * type — the discriminant pattern (`r.kind`, primitive) and the
   * shared-payload pattern (`spec.config` where every ServiceSpec arm
   * carries the same record). Lowers to `unionDisc` (the backend switches
   * on the runtime tag and reads the field from the concrete arm), which
   * composes with existing strEq/bin/switch nodes, so `r.kind === "ok"`
   * and `switch (r.kind)` work without dedicated test nodes. Anything else
   * on a union receiver is rejected specifically (narrow first). */
  export function lowerUnionProperty(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
    if (expr.questionDotToken) return null;
    const receiverIr = L.mapTypeOf(L.typeOf(expr.expression));
    if (receiverIr?.kind !== "union") return null;
    // Lower the receiver FIRST and read its actual IR union: a partially
    // narrowed receiver (checker type = a SUB-union of the binding's union)
    // stays the full union at runtime, and the tag switch must cover the
    // full union's arms.
    const value = L.lowerExpr(expr.expression);
    // A checker-union receiver whose VALUE lowered to a plain RECORD (the
    // merged-signature fiction — `runner(cmd, args)` where runner joined
    // a structural runner type with spawnSync's, and the local adopted
    // the record arm): read the record field directly, the dyn-receiver
    // fallback's discipline.
    // A checker-union receiver whose VALUE lowered checked-dynamic (a
    // never-tainted JS chain — `cmd[1].length` on `const cmd = ['pwd',
    // []]`, where the element read stayed a dyn node): read through the
    // dyn keyed read like the unmappable-receiver path below the chain.
    if (value.type.kind === "dyn") {
      const key: IrExpr = { kind: "strLit", value: expr.name.text, type: STRING, loc: locOf(expr.name) };
      return checkedDynKeyGet(L, { kind: "dynKeyGet", key, value, type: DYN, loc: locOf(expr) });
    }
    if (value.type.kind === "record") {
      const shape = L.shapes.get(value.type.shapeId);
      const f = shape?.fields.find((x) => x.name === expr.name.text);
      if (f) {
        return {
          kind: "recordGet",
          obj: value,
          shapeId: value.type.shapeId,
          field: f.name,
          type: f.type,
          loc: locOf(expr),
        };
      }
      return null;
    }
    if (value.type.kind !== "union") {
      // The checker's union comes from something the lowering does not
      // model — a JSDoc cast in JavaScript (`/** @type {A | B} */ (node)
      // .op`, whose value lowers as its declared base class): there is no
      // runtime narrowing to read through, so name it (GH #107: this was
      // a thrown lowerer bug out of analyze()).
      L.unsupported(
        "SC1090",
        expr,
        `reading '${expr.name.text}' through a receiver the checker types '${L.checker.typeToString(L.typeOf(expr.expression))}' but whose value is '${L.fmt(value.type)}' (a JSDoc @type cast has no lowering — the value keeps its own type)`,
      );
    }
    const def = L.unions.get(value.type.unionId);
    if (!def) throw new Error(`lowerer bug: unknown union ${value.type.unionId}`);
    const field = expr.name.text;
    // `x.byteLength` over ArrayBuffer and typed-array arms (cosmokit's
    // `Source` shapes — docs/design/arraybuffer.md step 2), and the view
    // members `byteOffset`/`buffer` over typed-array arms (ArrayBufferView):
    // each arm's own read, chosen by the tag.
    // A view member the checker admits on a narrowed receiver whose value
    // still carries ArrayBuffer arms (`ArrayBuffer | ArrayBufferView` past
    // an `instanceof ArrayBuffer` test) reads the view arms only: an
    // ArrayBuffer reaching the last arm's narrow is the S122 fence.
    const viewField = field === "byteOffset" || field === "buffer";
    const allBuffers = def.arms.every((a) => a.kind === "arraybuffer" || a.kind === "bytes");
    if (
      (field === "byteLength" && allBuffers) ||
      (viewField && L.sharedDynamic && allBuffers && def.arms.some((a) => a.kind === "bytes"))
    ) {
      const loc = locOf(expr);
      const unionId = value.type.unionId;
      const t = L.declareHiddenLocal("%ab.u", value.type);
      const ref: IrExpr = { kind: "varRef", localId: t.id, type: value.type, loc };
      const tags = def.arms.flatMap((a, i) => (viewField && a.kind !== "bytes" ? [] : [i]));
      const read = (i: number): IrExpr => {
        const arm = def.arms[i]!;
        const narrowed: IrExpr = { kind: "unionNarrow", unionId, tag: i, value: ref, type: arm, loc };
        if (arm.kind === "arraybuffer") return { kind: "libCall", fn: "ab.byteLength", args: [narrowed], type: F64, loc };
        if (field === "buffer") return { kind: "bytesIntrinsic", method: "buffer", receiver: narrowed, args: [], type: ARRAYBUFFER_T, loc };
        return { kind: "bytesIntrinsic", method: field === "byteOffset" ? "byteOffset" : "byteLength", receiver: narrowed, args: [], type: F64, loc };
      };
      const resultT: IrType = field === "buffer" ? ARRAYBUFFER_T : F64;
      let result = read(tags[tags.length - 1]!);
      for (let k = tags.length - 2; k >= 0; k--) {
        const i = tags[k]!;
        result = {
          kind: "ternary",
          cond: { kind: "unionIsTag", unionId, tag: i, negated: false, value: ref, type: BOOL, loc },
          then: read(i),
          else_: result,
          type: resultT,
          loc,
        };
      }
      return { kind: "seqExpr", stmts: [{ kind: "varDecl", localId: t.id, init: value, loc }], result, type: resultT, loc };
    }
    if (field === "length") {
      const au = arrayUnionOf(L, value.type);
      if (au !== null) return arrayUnionLength(L, au, value, locOf(expr));
    }
    let common: IrType | null = null;
    for (const arm of def.arms) {
      let ft: IrType | undefined;
      if (arm.kind === "record") {
        ft = L.shapes.get(arm.shapeId)?.fields.find((f) => f.name === field)?.type;
      } else if (arm.kind === "object") {
        ft = L.classes.get(arm.className)?.fields.get(field);
      }
      if (!ft || ft.kind === "void" || isUnitType(ft) || (common && !typeEquals(common, ft))) {
        common = null;
        break;
      }
      common = ft;
    }
    if (common) {
      return {
        kind: "unionDisc",
        unionId: value.type.unionId,
        field,
        value,
        type: common,
        loc: locOf(expr),
      };
    }
    // The arms answer DIFFERENT types (or through index signatures / unit
    // arms): the JOIN path — `env.PORTLESS_PORT` on `ProcessEnv |
    // Record<string, string>`, the tail read of `loaded?.config.script`.
    const key: IrExpr = { kind: "strLit", value: field, type: STRING, loc: locOf(expr.name) };
    const keyed = lowerUnionKeyedRead(L, expr, value.type.unionId, value, key, field);
    if (keyed) return keyed;
    // A JavaScript read through a value that is ONE class or record, or
    // null/undefined (`this.parent.name` on a `Command | null` field —
    // nothing in JS narrows it first): Node's TypeError on the unit arms,
    // the field read otherwise.
    if (isJsSourceFile(expr.getSourceFile())) {
      const dataArms = def.arms.flatMap((a, i) => (isUnitType(a) ? [] : [{ a, i }]));
      const only = dataArms.length === 1 ? dataArms[0]! : null;
      const ft = only === null ? undefined
        : only.a.kind === "object" ? L.classes.get(only.a.className)?.fields.get(field)
        : only.a.kind === "record" ? L.shapes.get(only.a.shapeId)?.fields.find((f) => f.name === field)?.type
        : undefined;
      if (only !== null && ft !== undefined) {
        const loc = locOf(expr);
        const narrowed: IrExpr = { kind: "unionNarrow", unionId: value.type.unionId, tag: only.i, value: assertedRecvGuardFor(L, value, field, loc), type: only.a, loc };
        if (only.a.kind === "object") return { kind: "fieldGet", obj: narrowed, className: only.a.className, field, type: ft, loc };
        if (only.a.kind === "record") return { kind: "recordGet", obj: narrowed, shapeId: only.a.shapeId, field, type: ft, loc };
      }
    }
    // GH #171: class arms, or a union the checker narrowed part of the way.
    const member = classUnionMember(L, expr, value);
    if (member) return member;
    L.unsupported(
      "SC1090",
      expr,
      `reading '${field}' on a union-typed value (every arm must be an object/record ` +
        `with a same-typed field '${field}'; ` +
        `${NARROW_FIRST})`,
    );
  }

/** Is `e` a receiver whose `!` or `as` may have hidden null or undefined?
 * Not under an earlier `?.` (`a?.b!.c`): `!` does not end a chain, whose
 * undefined is the answer. Parentheses do (`(a?.b!).c`). */
function assertedReceiver(e: ts.Expression): boolean {
  const ended = ts.isParenthesizedExpression(e);
  while (ts.isParenthesizedExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
  return (ts.isNonNullExpression(e) || ts.isAsExpression(e) || ts.isTypeAssertion(e)) && (ended || !chainGuardedByQuestionDot(e));
}

/** The unionDisc generalization: a keyed read on a union receiver whose
   * arms answer DIFFERENT (but joinable) types. Each arm contributes its
   * declared answer — a declared field's type (literal keys), an
   * index-signature arm's value type (plus its declared fields' types for
   * runtime keys, which reach them through the keyed-read helper), and
   * UNDEFINED for unit arms (reachable only through optional-chain tails,
   * where JS short-circuits to undefined; a unit arm the checker narrowed
   * away is simply unreachable). The result type is the JOIN of those
   * answers; every arm's answer is the join itself, one of its arms, or
   * (a named field) a smaller union of them, which the read re-tags
   * (`rows: T[]` on one arm and `rows: null` on the other: a field typed
   * `null` alone is stored as the null/undefined union — unionArmReads).
   * Returns null when any arm cannot answer — the caller owns the fence
   * message. The caller (the property/element dispatch) maybeNarrows. */
  export function lowerUnionKeyedRead(L: Lowerer, expr: ts.Expression,
    unionId: string,
    value: IrExpr,
    key: IrExpr,
    literalField: string | null,): IrExpr | null {
    const def = L.unions.get(unionId);
    if (!def) return null;
    // Pass 1: per-arm declared answers, joined into the result type.
    const joinArms: IrType[] = [];
    const seen = new Set<string>();
    const push = (t: IrType): void => {
      const k = typeKey(t);
      if (!seen.has(k)) {
        seen.add(k);
        joinArms.push(t);
      }
    };
    const pushAnswer = (t: IrType): boolean => {
      if (t.kind === "void") return false;
      if (t.kind === "union") {
        const inner = L.unions.get(t.unionId);
        if (!inner) return false;
        for (const a of inner.arms) push(a);
        return true;
      }
      push(t);
      return true;
    };
    for (const arm of def.arms) {
      if (isUnitType(arm)) {
        push(UNDEFINED_T);
        continue;
      }
      if (arm.kind !== "record") return null;
      const shape = L.shapes.get(arm.shapeId);
      if (!shape || shape.tuple) return null;
      const declared =
        literalField !== null ? shape.fields.find((f) => f.name === literalField)?.type : undefined;
      if (declared) {
        if (!pushAnswer(declared)) return null;
        continue;
      }
      // Runtime keys can reach the declared fields through the keyed-read
      // helper's string switch — every one joins.
      if (literalField === null) {
        for (const f of shape.fields) if (!pushAnswer(f.type)) return null;
      }
      if (!shape.indexValue) {
        if (literalField === null && shape.fields.length > 0) continue;
        return null;
      }
      if (!pushAnswer(shape.indexValue)) return null;
    }
    if (joinArms.length === 0) return null;
    // A field typed `null` alone is stored as the null/undefined union
    // (types/type-queries.ts unitOnlyUnion): the undefined arm it brings is
    // the representation's, not the program's, and leaves the join where
    // the checker types the member without it. (An undefined that a lying
    // cast put there still reads as undefined: every union holds it, S119.)
    const undefAt = joinArms.findIndex((a) => a.kind === "undefinedT");
    if (undefAt >= 0 && joinArms.length > 2 && literalField !== null && !memberMayBeUndefined(L, expr, def.arms, literalField)) {
      joinArms.splice(undefAt, 1);
    }
    // The join must be a BUILDABLE union: arm kinds the union invariants
    // admit (no map/dyn/jsval/generator arms; func arms only beside
    // func/unit siblings — unionFuncSetArmsOk, the validator's rule). A
    // join mixing, say, a func answer with data answers has no union to
    // surface as; the caller owns the fence message.
    if (
      joinArms.length > 1 &&
      (!unionFuncSetArmsOk(joinArms) ||
        joinArms.some((a) => a.kind === "map" || a.kind === "dyn" || a.kind === "jsval" || a.kind === "generator" || a.kind === "caught"))
    ) {
      return null;
    }
    joinArms.sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));
    const type: IrType =
      joinArms.length === 1 ? joinArms[0]! : { kind: "union", unionId: L.unions.intern(joinArms) };
    // Pass 2: every arm's answer must SURFACE as the join, and index arms
    // must pass the single-record keyed-read constraints (the helper is
    // shared with recordKeyGet, its missing-key policy included).
    const surfaces = (t: IrType): boolean =>
      typeEquals(t, type) || (type.kind === "union" && L.armTag(type.unionId, t) >= 0);
    // A declared answer that is a smaller union than the join (whose arms
    // hold all of its arms, by pass 1) needs a re-tag: unionArmReads.
    let retags = false;
    for (const arm of def.arms) {
      if (isUnitType(arm)) {
        if (!(type.kind === "union" && L.armTag(type.unionId, UNDEFINED_T) >= 0)) return null;
        continue;
      }
      if (arm.kind !== "record") return null;
      const shape = L.shapes.get(arm.shapeId);
      if (!shape) return null;
      const declared =
        literalField !== null ? shape.fields.find((f) => f.name === literalField)?.type : undefined;
      if (declared) {
        if (!surfaces(declared)) {
          if (declared.kind !== "union" || type.kind !== "union") return null;
          retags = true;
        }
        continue;
      }
      const ovfShape = literalField !== null && shape.indexValue ? { ...shape, fields: [] } : shape;
      if (!recordKeyResultOk(L, ovfShape, type)) return null;
    }
    // A unit arm answers undefined only where it cannot be reached (an
    // optional-chain tail, a receiver the checker narrowed). Where the
    // checker still types the receiver as possibly null/undefined, the
    // read is one a suppressed (or JavaScript-relaxed) error let through,
    // and Node throws there, as it does for one an assertion (`x!.k`, `(x
    // as T).k`) let through, or for a step past a chain's `?.` that
    // passed (`a?.b!.k`): the receiver passes the unit-arm guard
    // (Node's "Cannot read properties of undefined (reading 'k')").
    let recv = value;
    if (def.arms.some(isUnitType) && (ts.isPropertyAccessExpression(expr) || ts.isElementAccessExpression(expr)) &&
        expr.questionDotToken === undefined) {
      const inChain = insideHandledChain(L, expr.expression);
      const narrowed = !inChain && L.chainNarrowedType.has(expr.expression);
      const rt = L.typeOf(expr.expression);
      const parts = rt.isUnionType() ? rt.getTypes() : [rt];
      if (inChain || (!narrowed && (assertedReceiver(expr.expression) ||
          parts.some((p) => (p.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void)) !== 0)))) {
        const loc = locOf(expr);
        if (literalField !== null) {
          recv = assertedRecvGuardFor(L, value, literalField, loc);
        } else {
          // Node's message names the runtime key; the guard spells a
          // static one, so a computed key on a unit arm stops by name
          // (an interned helper: the check stays straight-line here).
          recv = unitArmFence(L, value, loc);
        }
      }
    }
    if (retags && literalField !== null) return unionArmReads(L, unionId, recv, literalField, type, locOf(expr));
    return { kind: "unionKeyGet", unionId, key, value: recv, type, loc: locOf(expr) };
  }

/** Can the member `field` of the receiver of `expr` be undefined, as the
 * checker types it? True too where that cannot be told: a receiver that may
 * itself be null or undefined, an arm answering through its index
 * signature, an access that is no member read. */
function memberMayBeUndefined(L: Lowerer, expr: ts.Expression, arms: readonly IrType[], field: string): boolean {
  if (!ts.isPropertyAccessExpression(expr) && !ts.isElementAccessExpression(expr)) return true;
  const declared = (a: IrType): boolean => a.kind === "record" && (L.shapes.get(a.shapeId)?.fields.some((f) => f.name === field) ?? false);
  if (!arms.every(declared)) return true;
  const prop = L.checker.getPropertyOfType(L.typeOf(expr.expression), field);
  if (!prop || (prop.flags & ts.SymbolFlags.Optional) !== 0) return true;
  const t = L.checker.getTypeOfSymbol(prop);
  const open = ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.Any | ts.TypeFlags.Unknown;
  return (t.isUnionType() ? t.getTypes() : [t]).some((p) => (p.flags & open) !== 0);
}

/** lowerUnionKeyedRead's read of the named field `field` where an arm's
 * answer is a smaller union than the join `type`: the receiver evaluated
 * once, then each arm's own read, chosen by its tag and coerced into the
 * join. The re-tag hands the same payload on, so an array or record read
 * this way is the field's own. Unit arms answer undefined, as the keyed
 * read's do. */
function unionArmReads(L: Lowerer, unionId: string, value: IrExpr, field: string, type: IrType, loc: SrcLoc): IrExpr | null {
  const arms = L.unions.get(unionId)!.arms;
  return overOnce(L, value, (u) => {
    const answers: IrExpr[] = [];
    for (const [tag, arm] of arms.entries()) {
      let read: IrExpr;
      if (arm.kind === "record") {
        const shapeId = arm.shapeId;
        const obj: IrExpr = { kind: "unionNarrow", unionId, tag, value: u, type: arm, loc };
        const declared = L.shapes.get(shapeId)?.fields.find((f) => f.name === field)?.type;
        read = declared
          ? { kind: "recordGet", obj, shapeId, field, type: declared, loc }
          : { kind: "recordKeyGet", obj, shapeId, key: { kind: "strLit", value: field, type: STRING, loc }, overflowOnly: true, type, loc };
      } else {
        read = { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc };
      }
      const answer = L.coerceToExpected(read, type);
      if (!typeEquals(answer.type, type)) return null;
      answers.push(answer);
    }
    return answers.reduceRight((rest, then, tag) => ({
      kind: "ternary",
      cond: { kind: "unionIsTag", unionId, tag, negated: false, value: u, type: BOOL, loc },
      then,
      else_: rest,
      type,
      loc,
    }));
  });
}
