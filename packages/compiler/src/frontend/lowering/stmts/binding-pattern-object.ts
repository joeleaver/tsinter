/* The object-pattern arm of lowerBindingPattern: one object binding
 * pattern level, dispatched on the source's IR type (checked-dynamic values
 * in JavaScript files, class instances, strings, arrays, records). */
import { isDualMember } from "../dual-shape.js";
import { guardPatternKey, patternKeyText, patternRead } from "./pattern-key.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { ClassInfo } from "../classes/class-info.js";
import { classInstanceRestValue } from "../class-rest.js";
import { DYN, F64, IrExpr, IrStmt, IrType, STRING, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { STR_METHODS } from "../surfaces/methods.js";
import { applyBindingDefault, objectRestValue } from "./binding-defaults.js";
import { patternBindingType, patternKeyNameOf } from "./destructure-common.js";

/** One OBJECT pattern level: the arm for the source's IR type. Each arm
 * emits a declaration (or global assignment) per bound name into `out`,
 * recursing through hidden temps for nested patterns; the first arm that
 * matches lowers the whole level. */
export function lowerObjectBindingPattern(
  L: Lowerer,
  pattern: ts.ObjectBindingPattern,
  srcRef: () => IrExpr,
  srcType: IrType,
  isLet: boolean,
  out: IrStmt[],
): void {
  if (pattern.elements.length === 0) {
    checkEmptyObjectPattern(L, pattern, srcType);
    return;
  }
  if (srcType.kind === "dyn" && isJsSourceFile(pattern.getSourceFile())) {
    lowerDynMembersInJs(L, pattern, srcRef, isLet, out);
    return;
  }
  if (srcType.kind === "object") {
    const info = L.classes.get(srcType.className);
    if (!info) L.flushDeferredClass(srcType.className);
    if (info) {
      lowerClassInstanceMembers(L, pattern, srcRef, srcType, info, isLet, out);
      return;
    }
  }
  if (srcType.kind === "string") {
    lowerStringMembers(L, pattern, srcRef, isLet, out);
    return;
  }
  if (srcType.kind === "array") {
    lowerArrayMembers(L, pattern, srcRef, isLet, out);
    return;
  }
  if (srcType.kind === "union" && lowerRecordUnionMembers(L, pattern, srcRef, srcType, isLet, out)) return;
  if (srcType.kind !== "record") {
    L.unsupported(
      "SC1031",
      pattern,
      srcType.kind === "object"
        ? "object destructuring of class instances (read the fields directly — accessors make the desugar observable)"
        : `object destructuring of non-record values (the source is ${srcType.kind}-typed)`,
    );
  }
  lowerRecordMembers(L, pattern, srcRef, srcType, isLet, out);
}

/**
 * `var {} = e`, `for (const {} of ns)`: RequireObjectCoercible and
 * nothing else — a pure no-op past the source's own evaluation for
 * every statically non-nullish kind, record or not (the assignment
 * path's rule); possibly-nullish sources would throw in JS and keep
 * a fence.
 */
function checkEmptyObjectPattern(L: Lowerer, pattern: ts.ObjectBindingPattern, srcType: IrType): void {
  if (
    isUnitType(srcType) ||
    (srcType.kind === "union" && (L.unions.get(srcType.unionId)?.arms.some(isUnitType) ?? true))
  ) {
    L.unsupported(
      "SC1031",
      pattern,
      "empty-pattern destructuring from a possibly-nullish source (JS throws TypeError when it is null/undefined at runtime — narrow first)",
    );
  }
}

/**
 * A CHECKED-DYNAMIC source in a JavaScript file (`const { x } = anyValue`
 * — the Node-suite subscriber-payload idiom): each element is the
 * per-site dyn member read (dynKeyGet — Node's TypeError on a nullish
 * source, the undefined answer for absent members), with the JS
 * default applied exactly when the read answers undefined (lazily,
 * like a defaulted parameter). Bindings are dyn (the checker's `any`),
 * nested object patterns recurse through this same branch. TS files
 * keep the fence — annotations exist there.
 */
function lowerDynMembersInJs(
  L: Lowerer,
  pattern: ts.ObjectBindingPattern,
  srcRef: () => IrExpr,
  isLet: boolean,
  out: IrStmt[],
): void {
  for (const el of pattern.elements) {
    if (el.name === undefined) continue;
    const loc = locOf(el);
    if (el.dotDotDotToken) {
      // `{ mask: t, ...s }` (clack's prompt constructors, spinner's
      // options): the rest binds a FRESH object holding the source's
      // own enumerable members except the pattern's other names, in
      // the source's order — CopyDataProperties with its excluded
      // list (dyn.assignExcept never reads an excluded member). It
      // runs after the other elements' reads, as the rest element is
      // last; a nullish source has already thrown at the first of
      // those reads, so a pattern with no other element (whose own
      // RequireObjectCoercible would be the throw) keeps the fence.
      if (!L.sharedDynamic || L.engine) {
        L.unsupported(
          "SC1031",
          el,
          "rest elements over checked-dynamic sources (the remaining-fields object has no lowering yet)",
        );
      }
      const excluded: IrExpr[] = [];
      for (const sib of pattern.elements) {
        if (sib === el || sib.name === undefined || sib.dotDotDotToken) continue;
        const keyNode = sib.propertyName ?? (ts.isIdentifier(sib.name) ? sib.name : null);
        const folded = keyNode === null ? null : patternKeyNameOf(L, keyNode);
        if (folded === null) {
          L.unsupported("SC1031", el, "rest bindings beside computed keys (the consumed set is a runtime fact)");
        }
        excluded.push({ kind: "dynFrom", value: { kind: "strLit", value: folded, type: STRING, loc }, type: DYN, loc });
      }
      if (excluded.length === 0) {
        L.unsupported("SC1031", el, "object patterns holding only a rest element over checked-dynamic sources");
      }
      const value: IrExpr = {
        kind: "libCall",
        fn: "dyn.assignExcept",
        args: [
          { kind: "dynObjLit", fields: [], type: DYN, loc },
          srcRef(),
          { kind: "dynArrLit", elems: excluded, type: DYN, loc },
        ],
        type: DYN,
        loc,
      };
      L.bindPatternTarget(el.name, value, isLet, out);
      continue;
    }
    const prop = el.propertyName ?? el.name;
    const propName = ts.isIdentifier(prop) || ts.isComputedPropertyName(prop) || ts.isStringLiteralLike(prop) || ts.isNumericLiteral(prop)
      ? patternKeyNameOf(L, prop as ts.PropertyName)
      : null;
    if (propName === null) {
      L.unsupported("SC1031", el, "destructuring with computed keys that do not fold to one property name");
    }
    const hasRest = pattern.elements.some((e) => e.dotDotDotToken);
    if (hasRest) guardPatternKey(L, prop, propName, out);
    let value: IrExpr = {
      kind: "dynKeyGet",
      key: hasRest ? { kind: "strLit", value: propName, type: STRING, loc } : patternKeyText(L, prop, propName),
      value: srcRef(),
      type: DYN,
      loc,
    };
    if (el.initializer) {
      // The default fires exactly on the undefined read, evaluated
      // lazily (the ternary arm), like a defaulted dyn parameter.
      const readTmp = L.declareHiddenLocal("%destr", DYN);
      out.push({ kind: "varDecl", localId: readTmp.id, init: value, loc });
      value = applyBindingDefault(L, el, { kind: "varRef", localId: readTmp.id, type: DYN, loc }, out);
    }
    L.bindPatternTarget(el.name, value, isLet, out);
  }
}

/**
 * A CLASS-INSTANCE source (`const { previous, next } = path` —
 * the path-walker idiom): the desugar IS JS's — one member read
 * per element, left to right, at the element's pattern position:
 * declared fields read their slots and accessor properties call
 * their getters through the same fieldGetExpr dispatch as dotted
 * reads (base-chain accessors and setter-only rejections resolve
 * identically). Rest elements, methods, and names no class on the
 * chain declares keep named fences (a detached method would lose its
 * receiver silently; JS binds the prototype function).
 */
function lowerClassInstanceMembers(
  L: Lowerer,
  pattern: ts.ObjectBindingPattern,
  srcRef: () => IrExpr,
  srcType: IrType & { kind: "object" },
  info: ClassInfo,
  isLet: boolean,
  out: IrStmt[],
): void {
  for (const el of pattern.elements) {
    if (el.name === undefined) continue;
    const loc = locOf(el);
    if (el.dotDotDotToken) {
      // `{ a, ...rest }` over a class instance: the remaining
      // instance FIELDS pack fresh (classInstanceRestValue — JS's
      // CopyDataProperties copies own enumerable properties, which
      // for a class instance are exactly the fields).
      const consumed = new Set<string>();
      for (const sib of pattern.elements) {
        if (sib === el || sib.name === undefined || sib.dotDotDotToken) continue;
        const keyNode = sib.propertyName ?? (ts.isIdentifier(sib.name) ? sib.name : null);
        if (keyNode === null) continue; // defensive: a pattern target always carries a propertyName
        const folded = patternKeyNameOf(L, keyNode);
        if (folded === null) {
          L.unsupported("SC1031", el, "rest bindings beside computed keys (the consumed set is a runtime fact)");
        }
        consumed.add(folded);
      }
      L.bindPatternTarget(
        el.name,
        classInstanceRestValue(L, el, srcRef, srcType, info, consumed, patternBindingType(L, el.name)),
        isLet,
        out,
      );
      continue;
    }
    const prop = el.propertyName ?? el.name;
    const propName = ts.isIdentifier(prop) || ts.isComputedPropertyName(prop) || ts.isStringLiteralLike(prop) || ts.isNumericLiteral(prop)
      ? patternKeyNameOf(L, prop as ts.PropertyName)
      : null;
    if (propName === null) {
      L.unsupported("SC1031", el, "destructuring with computed keys that do not fold to one property name");
    }
    guardPatternKey(L, prop, propName, out);
    const fieldType = info.fields.get(propName);
    const getF = fieldType === undefined ? L.findMethodOn(info, `get:${propName}`) : null;
    const setF = fieldType === undefined ? L.findMethodOn(info, `set:${propName}`) : null;
    let value: IrExpr;
    if (fieldType !== undefined) {
      value = L.fieldGetExpr(
        { container: "class", obj: srcRef(), className: srcType.className, field: propName, fieldType },
        loc,
        el,
      );
    } else if (getF || setF) {
      value = L.fieldGetExpr(
        {
          container: "accessor",
          obj: srcRef(),
          className: srcType.className,
          field: propName,
          fieldType: getF ? getF.sig.ret : setF!.sig.params[0]!.type,
        },
        loc,
        el,
      );
      // A defaulted GETTER result lands in a hidden temp first: the
      // default's ternary mentions its operand twice (test + present
      // arm), and JS calls the getter once per element.
      if (el.initializer) {
        const got = L.declareHiddenLocal("%dget", value.type);
        out.push({ kind: "varDecl", localId: got.id, init: value, loc });
        value = { kind: "varRef", localId: got.id, type: value.type, loc };
      }
    } else {
      L.unsupported(
        "SC1031",
        el,
        L.findMethodOn(info, propName)
          ? `destructuring the method '${propName}' (a detached method loses its receiver — call it through the instance)`
          : `destructuring the property '${propName}' the class '${info.def.jsName ?? info.def.name}' does not declare`,
      );
    }
    if (el.initializer) value = applyBindingDefault(L, el, value, out);
    L.bindPatternTarget(el.name, value, isLet, out);
  }
}

/**
 * A STRING source under an OBJECT pattern (`const { length } = str`):
 * JS reads through the wrapper object, whose one own DATA property is
 * `length` — the strLen intrinsic, exact, renames and (dead) defaults
 * included (length always exists and is never undefined, so a default
 * never evaluates — JS's rule). Everything else on the wrapper is a
 * prototype METHOD (detached, it loses its receiver) or absent (the
 * read is undefined, which the binding's type cannot hold) — named
 * fences either way; rest packs the wrapper's own INDICES (JS's
 * CopyDataProperties copies one property per code UNIT) and fences
 * naming that. Callers vetted the source as a checker-typed string —
 * builtin identity tokens fence before reaching here.
 */
function lowerStringMembers(
  L: Lowerer,
  pattern: ts.ObjectBindingPattern,
  srcRef: () => IrExpr,
  isLet: boolean,
  out: IrStmt[],
): void {
  for (const el of pattern.elements) {
    if (el.name === undefined) continue;
    const loc = locOf(el);
    if (el.dotDotDotToken) {
      L.unsupported(
        "SC1031",
        el,
        "rest bindings over string sources (JS packs the wrapper's per-code-unit indices — split with [...s] instead)",
      );
    }
    const prop = el.propertyName ?? el.name;
    const propName = ts.isIdentifier(prop) || ts.isComputedPropertyName(prop) || ts.isStringLiteralLike(prop) || ts.isNumericLiteral(prop)
      ? patternKeyNameOf(L, prop as ts.PropertyName)
      : null;
    if (propName === null) {
      L.unsupported("SC1031", el, "destructuring with computed keys that do not fold to one property name");
    }
    guardPatternKey(L, prop, propName, out);
    if (propName !== "length") {
      L.unsupported(
        "SC1031",
        el,
        Object.hasOwn(STR_METHODS, propName)
          ? `destructuring the method '${propName}' of a string (a detached method loses its receiver — call it through the value)`
          : `destructuring the property '${propName}' strings do not carry as data ('length' is the one own data property)`,
      );
    }
    let value: IrExpr = { kind: "strIntrinsic", method: "length", receiver: srcRef(), args: [], type: F64, loc };
    if (el.initializer) value = applyBindingDefault(L, el, value, out);
    L.bindPatternTarget(el.name, value, isLet, out);
  }
}

/**
 * An ARRAY source under an OBJECT pattern (`const { length } = arr`):
 * `length` is an own data property, read once at the destructure (the
 * arrIntrinsic — exact, renames and dead defaults included, lowerStringMembers's
 * rule). Index keys read holes/out-of-range slots as undefined,
 * methods detach from their receiver, and rest copies every index —
 * each a named fence.
 */
function lowerArrayMembers(
  L: Lowerer,
  pattern: ts.ObjectBindingPattern,
  srcRef: () => IrExpr,
  isLet: boolean,
  out: IrStmt[],
): void {
  for (const el of pattern.elements) {
    if (el.name === undefined) continue;
    if (el.dotDotDotToken) {
      L.unsupported("SC1031", el, "rest bindings over array sources under an object pattern (JS copies every index — use [...arr])");
    }
    const prop = el.propertyName ?? el.name;
    const propName = ts.isIdentifier(prop) || ts.isComputedPropertyName(prop) || ts.isStringLiteralLike(prop) || ts.isNumericLiteral(prop)
      ? patternKeyNameOf(L, prop as ts.PropertyName)
      : null;
    if (propName === null) {
      L.unsupported("SC1031", el, "destructuring with computed keys that do not fold to one property name");
    }
    guardPatternKey(L, prop, propName, out);
    if (propName !== "length") {
      L.unsupported(
        "SC1031",
        el,
        /^(0|[1-9][0-9]*)$/.test(propName)
          ? `destructuring the index '${propName}' of an array under an object pattern (a missing slot reads undefined — use an array pattern: const [a] = arr)`
          : `destructuring the member '${propName}' of an array ('length' is the one member an object pattern lowers — a method detaches from its receiver)`,
      );
    }
    let value: IrExpr = { kind: "arrIntrinsic", method: "length", receiver: srcRef(), args: [], type: F64, loc: locOf(el) };
    if (el.initializer) value = applyBindingDefault(L, el, value, out);
    L.bindPatternTarget(el.name, value, isLet, out);
  }
}

/** RECORD sources: each element reads its field (data fields, accessor
 * getter slots, index-signature overflow keys), a rest element the fresh
 * record of the unconsumed fields. */
function lowerRecordMembers(
  L: Lowerer,
  pattern: ts.ObjectBindingPattern,
  srcRef: () => IrExpr,
  srcType: IrType & { kind: "record" },
  isLet: boolean,
  out: IrStmt[],
): void {
  const shape = L.shapes.get(srcType.shapeId);
  if (!shape) throw new Error(`lowerer bug: destructuring unknown shape ${srcType.shapeId}`);
  const hasRest = pattern.elements.some((e) => e.dotDotDotToken);
  for (const el of pattern.elements) {
    if (el.name === undefined) continue; // 7 spells elisions as nameless elements
    // `{ a, ...rest }`: the rest binds a FRESH record of the unconsumed
    // fields (JS's CopyDataProperties makes a fresh object too, own
    // enumerable values copied at destructure time), the checker's own
    // rest type naming exactly which fields remain.
    if (el.dotDotDotToken) {
      L.bindPatternTarget(el.name, objectRestValue(L, el, srcRef, srcType, shape), isLet, out);
      continue;
    }
    const prop = el.propertyName ?? el.name;
    // Identifier keys spell themselves; string/numeric-literal and
    // FOLDABLE computed keys (`{ [k]: v }` where k's checker type
    // spells one property name — pure expressions only) resolve to the
    // same static field name tsc late-bound. Runtime-valued keys fence.
    const propName = ts.isIdentifier(prop) || ts.isComputedPropertyName(prop) || ts.isStringLiteralLike(prop) || ts.isNumericLiteral(prop)
      ? patternKeyNameOf(L, prop as ts.PropertyName)
      : null;
    if (propName === null) {
      L.unsupported("SC1031", el, "destructuring with computed keys that do not fold to one property name");
    }
    // An ACCESSOR property (%get:/%set: closure slots): the element's
    // read IS a getter call — once, at the element's pattern position
    // (JS reads destructured properties left to right). A setter-only
    // property keeps the read fence (Node binds undefined, which the
    // property's type cannot hold).
    const read = shape.fields.some((f) => f.name === propName) || (shape.indexValue !== undefined && !shape.tuple);
    if (!read) guardPatternKey(L, prop, propName, out);
    const getSlotT = shape.fields.find((f) => f.name === `%get:${propName}`)?.type;
    if (getSlotT !== undefined || shape.fields.some((f) => f.name === `%set:${propName}`)) {
      if (getSlotT?.kind !== "func") {
        L.unsupported(
          "SC1031",
          el,
          `destructuring the setter-only property '${propName}' (Node would bind undefined)`,
        );
      }
      const loc = locOf(el);
      const closure: IrExpr = { kind: "recordGet", obj: srcRef(), shapeId: srcType.shapeId, field: `%get:${propName}`, type: getSlotT, loc };
      // The getter call IS the element's read; a default applies to its
      // RESULT exactly like a data field's (undefined-arm test, lazy).
      // The result lands in a hidden temp first: the default's ternary
      // mentions its operand twice (test + present arm), and the getter
      // must run ONCE (JS calls it once per element).
      // Of a dual member the getter may be missing (a plain method beside one
      // that a getter supplies, GH #1134): the field's read asks, dual-pass.ts.
      // Only with that lift, so that no program built without it changes.
      const dual = L.refusalLifts.lifted("getter for a method") && isDualMember(shape, propName);
      let accessorValue: IrExpr = dual
        ? { kind: "recordGet", obj: srcRef(), shapeId: srcType.shapeId, field: propName, type: getSlotT.ret, loc }
        : { kind: "callValue", callee: closure, args: [], type: getSlotT.ret, loc };
      if (el.initializer) {
        const got = L.declareHiddenLocal("%dget", accessorValue.type);
        out.push({ kind: "varDecl", localId: got.id, init: accessorValue, loc });
        accessorValue = applyBindingDefault(L, el, { kind: "varRef", localId: got.id, type: accessorValue.type, loc }, out);
      }
      L.bindPatternTarget(el.name, accessorValue, isLet, out);
      continue;
    }
    const fieldType = shape.fields.find((f) => f.name === propName)?.type;
    if (!fieldType && shape.indexValue !== undefined && !shape.tuple) {
      // An UNDECLARED key of an INDEX-SIGNATURE shape (`const { m, n, p }
      // = ....groups` over `{ [key: string]: string }` — the groups
      // record, `Record<string, T>` tables generally): the overflow-map
      // read, exactly the dot access's recordKeyGet — a missing key
      // traps when the value type carries no undefined arm (the checker
      // claimed V), or binds the undefined arm (where a default applies
      // like any field's).
      const loc = locOf(el);
      let value: IrExpr = {
        kind: "recordKeyGet",
        obj: srcRef(),
        shapeId: srcType.shapeId,
        key: { kind: "strLit", value: propName, type: STRING, loc },
        overflowOnly: true,
        type: shape.indexValue,
        loc,
      };
      value = patternRead(L, prop, propName, value, srcRef(), shape, hasRest, out);
      if (el.initializer) value = applyBindingDefault(L, el, value, out);
      L.bindPatternTarget(el.name, value, isLet, out);
      continue;
    }
    if (!fieldType) {
      // The pattern names a field the source SHAPE does not carry —
      // `for (let {x = 1} of [{}])` (signature 08): tsc types the binding
      // from the DEFAULT, and under JS the read is always undefined, so
      // the default IS the binding when one exists (nested patterns
      // destructure it). Without a default there is no value these
      // bindings' types can hold — a named fence, never a lowerer-bug
      // throw.
      if (el.initializer) {
        const bodyT = patternBindingType(L, el.name);
        if (bodyT && bodyT.kind !== "void") {
          L.bindPatternTarget(el.name, L.lowerExprExpecting(el.initializer, bodyT), isLet, out);
          continue;
        }
      }
      L.unsupported(
        "SC1031",
        el,
        `destructuring the field '${propName}' the source's shape does not carry`,
      );
    }
    const loc = locOf(el);
    let value: IrExpr = {
      kind: "recordGet",
      obj: srcRef(),
      shapeId: srcType.shapeId,
      field: propName,
      type: fieldType,
      loc,
    };
    value = patternRead(L, prop, propName, value, srcRef(), shape, hasRest, out);
    // `{ tld = "localhost" }`: the element default applies exactly when
    // the field holds the undefined arm — the same undefined test and
    // narrow/retag as a defaulted parameter's prologue (declareParams).
    // The default evaluates LAZILY (ternary arm), in element order, so
    // it may reference names bound by EARLIER elements (`{ tld =
    // "localhost", tlds = [tld] }` — JS's left-to-right rule; the
    // earlier locals are already declared). A default on a field with
    // no undefined arm is dead code and never evaluates, exactly JS.
    // Nested-pattern targets take the same defaulted value and
    // destructure it (bindPatternTarget recurses).
    if (el.initializer) value = applyBindingDefault(L, el, value, out);
    L.bindPatternTarget(el.name, value, isLet, out);
  }
}

/** A RECORD-UNION source (`const { n } = x` on `R1 | R2`): each element
 * reads a member every arm has as a plain field at one type, through the
 * union's discriminated read (unionDisc, field-read.ts's), in element
 * order, a default applying as a record field's does. False, with nothing
 * emitted, when the pattern holds anything else (a rest element, a
 * computed key, a member an arm lacks or types otherwise, an accessor):
 * the caller's refusal stands. Unit N4 of
 * docs/design/narrowing-after-calls.md: a narrowed read the overlay widens
 * back to its declared record union meets this. */
function lowerRecordUnionMembers(
  L: Lowerer,
  pattern: ts.ObjectBindingPattern,
  srcRef: () => IrExpr,
  srcType: IrType & { kind: "union" },
  isLet: boolean,
  out: IrStmt[],
): boolean {
  const arms = L.unions.get(srcType.unionId)?.arms;
  if (arms === undefined || arms.length < 2 || arms.some((a) => a.kind !== "record")) return false;
  const reads: { el: ts.BindingElement; field: string; type: IrType }[] = [];
  for (const el of pattern.elements) {
    if (el.name === undefined) continue;
    if (el.dotDotDotToken) return false;
    const prop = el.propertyName ?? el.name;
    if (!(ts.isIdentifier(prop) || ts.isStringLiteralLike(prop) || ts.isNumericLiteral(prop))) return false;
    const field = patternKeyNameOf(L, prop as ts.PropertyName);
    if (field === null) return false;
    let common: IrType | null = null;
    for (const arm of arms) {
      const shape = arm.kind === "record" ? L.shapes.get(arm.shapeId) : undefined;
      const f = shape?.fields.find((x) => x.name === field);
      if (f === undefined || f.type.kind === "void" || (common !== null && !typeEquals(common, f.type))) return false;
      common = f.type;
    }
    reads.push({ el, field, type: common! });
  }
  for (const { el, field, type } of reads) {
    let value: IrExpr = { kind: "unionDisc", unionId: srcType.unionId, field, value: srcRef(), type, loc: locOf(el) };
    if (el.initializer) value = applyBindingDefault(L, el, value, out);
    L.bindPatternTarget(el.name!, value, isLet, out);
  }
  return true;
}
